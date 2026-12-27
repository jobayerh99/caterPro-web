import {
    getPaymentsFromDB,
    countPaymentsFromDB,
    getPaymentByIdFromDB,
    getPaymentBySessionIdFromDB,
    getPaidPaymentByBookingIdFromDB,
    getPendingPaymentByBookingIdFromDB,
    getLatestPaymentByBookingIdFromDB,
    insertPendingPaymentInDB,
    attachCheckoutSessionToPaymentInDB,
    markPendingPaymentFailedInDB,
    getBookingsInfoByIdsFromDB,
    markPaymentAndBookingPaidInDB,
} from "./model.js";
import { getBookingByIdFromDB, getUsersPublicInfoFromDB } from "../booking/model.js";
import { getStripeClient, getTrustedClientURL } from "../../config/stripe.js";

const PAYMENT_STATUSES = ["pending", "paid", "failed", "refunded"];
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;
const ORPHAN_INIT_TIMEOUT_MS = 15000;

// Stripe zero-decimal and three-decimal currency exponents.
// All other standard ISO currencies use 2 decimal places (or Intl fallback).
const ZERO_DECIMAL_CURRENCIES = new Set([
    "BIF", "CLP", "DJF", "GNF", "JPY", "KMF", "KRW", "MGA",
    "PYG", "RWF", "UGX", "VND", "VUV", "XAF", "XOF", "XPF",
]);
const THREE_DECIMAL_CURRENCIES = new Set(["BHD", "JOD", "KWD", "OMR", "TND"]);

function isValidId(id) {
    return typeof id === "string" && /^[0-9a-fA-F]{24}$/.test(id);
}

function userIdOf(req) {
    return req.user.sub || req.user.id;
}

function getCurrencyExponent(currency) {
    const code = String(currency || "").trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(code)) return null;
    if (ZERO_DECIMAL_CURRENCIES.has(code)) return 0;
    if (THREE_DECIMAL_CURRENCIES.has(code)) return 3;
    try {
        const resolved = new Intl.NumberFormat("en-US", {
            style: "currency",
            currency: code,
        }).resolvedOptions();
        return resolved.maximumFractionDigits ?? 2;
    } catch {
        return null;
    }
}

/**
 * Converts a major-unit database amount (e.g. 125.50 USD) into Stripe's
 * smallest currency unit (e.g. 12550 cents) using the currency exponent.
 */
function toMinorUnits(amount, currency) {
    const exponent = getCurrencyExponent(currency);
    if (exponent === null) {
        return { error: "Unsupported payment currency" };
    }
    if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0) {
        return { error: "Invalid booking payment amount" };
    }
    const factor = 10 ** exponent;
    const minor = Math.round(amount * factor);
    if (!Number.isSafeInteger(minor) || minor < 1 || Math.abs(amount * factor - minor) > 1e-4) {
        return { error: "Payment amount precision is invalid for this currency" };
    }
    return { minor, currency: String(currency).trim().toUpperCase() };
}

function parsePagination(query) {
    const page = query.page === undefined ? 1 : Number(query.page);
    let limit = query.limit === undefined ? DEFAULT_PAGE_SIZE : Number(query.limit);
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1) {
        return { error: "page and limit must be positive integers" };
    }
    limit = Math.min(limit, MAX_PAGE_SIZE);
    return { data: { page, limit, skip: (page - 1) * limit } };
}

async function enrichPaymentsForList(
    payments,
    { includeCustomer = true, includeManager = true, includeCustomerEmail = false } = {}
) {
    if (!payments.length) return [];
    const bookingIds = [...new Set(payments.map((p) => p.bookingId).filter(Boolean))];
    const personIds = [
        ...new Set(
            payments
                .flatMap((p) => [
                    includeCustomer ? p.customerId : null,
                    includeManager ? p.managerId : null,
                ])
                .filter(Boolean)
        ),
    ];

    const [bookings, people] = await Promise.all([
        getBookingsInfoByIdsFromDB(bookingIds),
        getUsersPublicInfoFromDB(personIds),
    ]);
    const bookingById = new Map(bookings.map((b) => [String(b._id), b]));
    const personById = new Map(people.map((u) => [String(u._id), u]));

    return payments.map((payment) => {
        const booking = bookingById.get(String(payment.bookingId));
        const customer = personById.get(String(payment.customerId));
        const manager = personById.get(String(payment.managerId));
        // Never expose the customer's email unless explicitly authorized
        // (customer's own views and the Admin ledger). Manager views get the
        // customer name only; the top-level customerEmail field is stripped too.
        const { customerEmail, ...paymentWithoutEmail } = payment;
        return {
            ...paymentWithoutEmail,
            ...(includeCustomerEmail ? { customerEmail } : {}),
            ...(includeCustomer
                ? {
                      customer: customer
                          ? includeCustomerEmail
                              ? { name: customer.name, email: customer.email }
                              : { name: customer.name }
                          : null,
                  }
                : {}),
            ...(includeManager
                ? { manager: manager ? { name: manager.name } : null }
                : {}),
            booking: booking
                ? {
                      packageName: booking.packageSnapshot?.name || "Catering Package",
                      eventDate: booking.eventDate,
                      eventType: booking.eventType,
                      guestCount: booking.guestCount,
                  }
                : null,
        };
    });
}

function handleStripeError(res, error, fallbackMessage) {
    if (error?.statusCode && !error?.type) {
        return res.status(error.statusCode).json({ message: error.message });
    }
    if (error?.type === "StripeInvalidRequestError" && error?.code === "resource_missing") {
        return res.status(404).json({ message: "Stripe checkout session not found" });
    }
    if (error?.type === "StripeAuthenticationError") {
        return res.status(503).json({ message: "Stripe authentication failed. Check server configuration." });
    }
    if (error?.type === "StripeConnectionError" || error?.type === "StripeAPIError") {
        return res.status(502).json({ message: "Payment gateway is temporarily unavailable. Please try again." });
    }
    return res.status(500).json({ message: fallbackMessage });
}

/**
 * Shared verified-session finalizer. Validates all Stripe session details
 * against authoritative MongoDB Payment and Booking documents before updating
 * Payment -> `paid` and Booking.paymentStatus -> `paid` (preserving
 * booking.status === "completed").
 */
async function verifyAndFinalizeSession({ stripe, sessionId, customerId, fallbackEmail }) {
    let session;
    try {
        session = await stripe.checkout.sessions.retrieve(sessionId, {
            expand: ["payment_intent"],
        });
    } catch (error) {
        return { errorStatus: error?.code === "resource_missing" ? 404 : 502, stripeError: error };
    }

    if (session.mode !== "payment") {
        return { errorStatus: 400, errorMessage: "Invalid checkout session mode" };
    }
    if (session.status !== "complete" || session.payment_status !== "paid") {
        return { errorStatus: 409, errorMessage: "Payment has not been completed on Stripe" };
    }

    const metaBookingId = session.metadata?.bookingId;
    const metaCustomerId = session.metadata?.customerId;
    const metaPaymentId = session.metadata?.paymentId;

    if (!isValidId(metaBookingId) || !isValidId(metaCustomerId)) {
        return { errorStatus: 400, errorMessage: "Checkout session is missing valid booking metadata" };
    }
    if (metaCustomerId !== customerId || session.client_reference_id !== metaBookingId) {
        return { errorStatus: 403, errorMessage: "This payment session does not belong to your account" };
    }

    const payment = await getPaymentBySessionIdFromDB(session.id);
    if (!payment) {
        return { errorStatus: 404, errorMessage: "Matching payment record not found for this session" };
    }
    if (metaPaymentId && String(payment._id) !== metaPaymentId) {
        return { errorStatus: 409, errorMessage: "Payment session mapping mismatch" };
    }
    if (payment.customerId !== customerId || payment.bookingId !== metaBookingId) {
        return { errorStatus: 403, errorMessage: "Payment record does not match your account or booking" };
    }

    const booking = await getBookingByIdFromDB(payment.bookingId);
    if (!booking) {
        return { errorStatus: 404, errorMessage: "Associated booking not found" };
    }
    if (booking.customerId !== customerId) {
        return { errorStatus: 403, errorMessage: "You do not own this booking" };
    }
    if (booking.status !== "completed") {
        return { errorStatus: 409, errorMessage: "Booking must be completed before payment verification" };
    }

    // Idempotency: if this exact session already succeeded, return the saved result.
    if (payment.paymentStatus === "paid" && booking.paymentStatus === "paid") {
        return {
            ok: true,
            alreadyVerified: true,
            payment,
            booking: {
                _id: String(booking._id),
                status: booking.status,
                paymentStatus: booking.paymentStatus,
            },
        };
    }

    const existingPaid = await getPaidPaymentByBookingIdFromDB(payment.bookingId);
    if (existingPaid && String(existingPaid._id) !== String(payment._id)) {
        return { errorStatus: 409, errorMessage: "A verified payment already exists for this booking" };
    }

    if (payment.paymentStatus !== "pending") {
        return { errorStatus: 409, errorMessage: "This payment attempt is no longer active" };
    }

    // Validate amount and currency in minor units against authoritative MongoDB records.
    // Integer minor-unit comparison only — never float equality on major-unit amounts.
    const bookingCurrency = String(booking.currency || "USD").toUpperCase();
    const paymentCurrency = String(payment.currency || "").toUpperCase();
    const sessionCurrency = String(session.currency || "").toUpperCase();
    const converted = toMinorUnits(booking.totalAmount, bookingCurrency);
    if (converted.error) {
        return { errorStatus: 409, errorMessage: converted.error };
    }
    // Prefer the stored integer amountMinor; fall back to deriving it from the
    // stored payment amount for legacy records created before amountMinor existed.
    const paymentMinor = Number.isSafeInteger(payment.amountMinor)
        ? { minor: payment.amountMinor }
        : toMinorUnits(payment.amount, paymentCurrency);
    if (
        paymentMinor.error ||
        paymentMinor.minor !== converted.minor ||
        paymentCurrency !== bookingCurrency ||
        sessionCurrency !== bookingCurrency ||
        session.amount_total !== converted.minor
    ) {
        return { errorStatus: 409, errorMessage: "Payment amount or currency mismatch detected" };
    }

    const paymentIntentId =
        typeof session.payment_intent === "string"
            ? session.payment_intent
            : session.payment_intent?.id || null;
    const paymentMethod =
        (typeof session.payment_intent === "object" &&
            session.payment_intent?.payment_method_types?.[0]) ||
        session.payment_method_types?.[0] ||
        "card";
    const customerEmail =
        session.customer_details?.email ||
        session.customer_email ||
        fallbackEmail ||
        payment.customerEmail ||
        "";
    const paidAt = new Date();

    const outcome = await markPaymentAndBookingPaidInDB({
        paymentId: String(payment._id),
        bookingId: String(booking._id),
        stripePaymentStatus: session.payment_status,
        stripePaymentIntentId: paymentIntentId,
        paymentMethod,
        customerEmail,
        paidAt,
    });

    if (outcome?.conflict === "payment_not_pending") {
        const [latestPayment, latestBooking] = await Promise.all([
            getPaymentByIdFromDB(String(payment._id)),
            getBookingByIdFromDB(String(booking._id)),
        ]);
        if (latestPayment?.paymentStatus === "paid" && latestBooking?.paymentStatus === "paid") {
            return {
                ok: true,
                alreadyVerified: true,
                payment: latestPayment,
                booking: {
                    _id: String(latestBooking._id),
                    status: latestBooking.status,
                    paymentStatus: latestBooking.paymentStatus,
                },
            };
        }
        return { errorStatus: 409, errorMessage: "Payment status changed concurrently" };
    }

    const updatedPayment = await getPaymentByIdFromDB(String(payment._id));
    return {
        ok: true,
        alreadyVerified: false,
        payment: updatedPayment,
        booking: {
            _id: String(booking._id),
            status: booking.status,
            paymentStatus: "paid",
        },
    };
}

// ---------------- Customer Checkout & Verification (Phase 9) ----------------

export async function createCheckoutSession(req, res) {
    let insertedPaymentId = null;
    let stripe;
    try {
        const { bookingId } = req.body || {};
        if (!isValidId(bookingId)) {
            return res.status(400).json({ message: "A valid bookingId is required" });
        }

        const customerId = userIdOf(req);
        const booking = await getBookingByIdFromDB(bookingId);
        // Never leak another customer's booking existence.
        if (!booking || booking.customerId !== customerId) {
            return res.status(404).json({ message: "Booking not found" });
        }
        if (booking.paymentStatus === "paid") {
            return res.status(409).json({ message: "This booking has already been paid" });
        }
        if (booking.status !== "completed") {
            return res.status(409).json({
                message: "Payment is only allowed after the event is completed",
            });
        }

        const converted = toMinorUnits(booking.totalAmount, booking.currency || "USD");
        if (converted.error) {
            return res.status(400).json({ message: converted.error });
        }

        stripe = getStripeClient();
        const clientURL = getTrustedClientURL();

        const existingPaid = await getPaidPaymentByBookingIdFromDB(bookingId);
        if (existingPaid) {
            return res.status(409).json({ message: "This booking has already been paid" });
        }

        // Check for an existing pending payment attempt on this booking.
        const existingPending = await getPendingPaymentByBookingIdFromDB(bookingId);
        if (existingPending) {
            if (existingPending.stripeCheckoutSessionId) {
                let existingSession;
                try {
                    existingSession = await stripe.checkout.sessions.retrieve(
                        existingPending.stripeCheckoutSessionId
                    );
                } catch (err) {
                    if (err?.code !== "resource_missing") {
                        return handleStripeError(res, err, "Unable to verify active checkout session");
                    }
                }

                if (
                    existingSession &&
                    existingSession.status === "open" &&
                    existingSession.url &&
                    (!existingSession.expires_at || existingSession.expires_at * 1000 > Date.now())
                ) {
                    return res.status(200).json({
                        url: existingSession.url,
                        sessionId: existingSession.id,
                        paymentId: String(existingPending._id),
                        reused: true,
                    });
                }

                if (existingSession?.status === "complete" && existingSession?.payment_status === "paid") {
                    await verifyAndFinalizeSession({
                        stripe,
                        sessionId: existingSession.id,
                        customerId,
                        fallbackEmail: req.user.email,
                    });
                    return res.status(409).json({
                        message: "A completed payment already exists for this booking",
                    });
                }

                // Expired or missing on Stripe: mark this attempt failed and allow retry.
                await markPendingPaymentFailedInDB(
                    String(existingPending._id),
                    existingSession?.payment_status || "expired",
                    "Checkout session expired"
                );
            } else {
                const ageMs = Date.now() - new Date(existingPending.createdAt).getTime();
                if (ageMs < ORPHAN_INIT_TIMEOUT_MS) {
                    return res.status(409).json({
                        message: "Checkout is already being initialized for this booking. Please wait a moment.",
                    });
                }
                await markPendingPaymentFailedInDB(
                    String(existingPending._id),
                    "unpaid",
                    "Incomplete checkout initialization"
                );
            }
        }

        // Reserve a single pending payment slot (protected by uniq_pending_booking index).
        const now = new Date();
        const paymentDoc = {
            bookingId,
            customerId,
            managerId: booking.managerId,
            packageId: booking.packageId,
            amount: booking.totalAmount,
            currency: converted.currency,
            amountMinor: converted.minor,
            paymentMethod: "card",
            paymentStatus: "pending",
            stripePaymentStatus: "unpaid",
            stripeCheckoutSessionId: null,
            stripePaymentIntentId: null,
            customerEmail: req.user.email || "",
            paidAt: null,
            createdAt: now,
        };

        try {
            const insertRes = await insertPendingPaymentInDB(paymentDoc);
            insertedPaymentId = String(insertRes.insertedId);
        } catch (err) {
            if (err?.code === 11000) {
                return res.status(409).json({
                    message: "A payment request is already in progress for this booking",
                });
            }
            throw err;
        }

        // Represent per-person snapshot pricing when exact in minor units;
        // otherwise use totalMinor to guarantee zero rounding mismatch.
        const perPersonMinor = toMinorUnits(booking.pricePerPerson, converted.currency);
        const exactLineMath =
            !perPersonMinor.error && perPersonMinor.minor * booking.guestCount === converted.minor;

        const lineItem = exactLineMath
            ? {
                  price_data: {
                      currency: converted.currency.toLowerCase(),
                      unit_amount: perPersonMinor.minor,
                      product_data: {
                          name: booking.packageSnapshot?.name || "Catering Package",
                          description: `${booking.eventType} · ${booking.guestCount} guests`,
                      },
                  },
                  quantity: booking.guestCount,
              }
            : {
                  price_data: {
                      currency: converted.currency.toLowerCase(),
                      unit_amount: converted.minor,
                      product_data: {
                          name: booking.packageSnapshot?.name || "Catering Package",
                          description: `${booking.eventType} · ${booking.guestCount} guests`,
                      },
                  },
                  quantity: 1,
              };

        let session;
        try {
            session = await stripe.checkout.sessions.create({
                mode: "payment",
                // Stripe API >= 2026-09-30 removed `payment_method_types` on
                // Checkout Sessions; `allowed_payment_method_types` is the
                // supported replacement for restricting to card only.
                allowed_payment_method_types: ["card"],
                customer_email: req.user.email || undefined,
                client_reference_id: bookingId,
                line_items: [lineItem],
                metadata: {
                    bookingId,
                    paymentId: insertedPaymentId,
                    customerId,
                    managerId: booking.managerId,
                    packageId: booking.packageId,
                    guestCount: String(booking.guestCount),
                    amount: String(booking.totalAmount),
                    currency: converted.currency,
                },
                success_url: `${clientURL}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
                cancel_url: `${clientURL}/payment/cancel?bookingId=${bookingId}`,
            });
        } catch (stripeErr) {
            await markPendingPaymentFailedInDB(
                insertedPaymentId,
                "unpaid",
                "Stripe session initialization failed"
            ).catch(() => {});
            return handleStripeError(res, stripeErr, "Failed to initialize Stripe checkout");
        }

        // Persist the Stripe Checkout Session ID before reporting success.
        try {
            const attachRes = await attachCheckoutSessionToPaymentInDB(insertedPaymentId, session.id);
            if (attachRes.matchedCount === 0) {
                throw new Error("Failed to link checkout session to payment record");
            }
        } catch {
            // Expire orphaned Stripe session so it cannot be paid without a DB mapping.
            await stripe.checkout.sessions.expire(session.id).catch(() => {});
            await markPendingPaymentFailedInDB(
                insertedPaymentId,
                "unpaid",
                "Database persistence failed for checkout session"
            ).catch(() => {});
            return res.status(500).json({ message: "Failed to persist checkout session" });
        }

        return res.status(200).json({
            url: session.url,
            sessionId: session.id,
            paymentId: insertedPaymentId,
            reused: false,
        });
    } catch (error) {
        if (insertedPaymentId) {
            await markPendingPaymentFailedInDB(
                insertedPaymentId,
                "unpaid",
                "Checkout initialization error"
            ).catch(() => {});
        }
        return handleStripeError(res, error, "Failed to create checkout session");
    }
}

export async function verifyCheckoutSession(req, res) {
    try {
        const { sessionId } = req.body || {};
        if (typeof sessionId !== "string" || !/^cs_[a-zA-Z0-9_]+$/.test(sessionId.trim())) {
            return res.status(400).json({ message: "A valid Stripe sessionId is required" });
        }

        const stripe = getStripeClient();
        const result = await verifyAndFinalizeSession({
            stripe,
            sessionId: sessionId.trim(),
            customerId: userIdOf(req),
            fallbackEmail: req.user.email,
        });

        if (result.stripeError) {
            return handleStripeError(res, result.stripeError, "Failed to verify Stripe session");
        }
        if (result.errorStatus) {
            return res.status(result.errorStatus).json({ message: result.errorMessage });
        }

        return res.status(200).json({
            verified: true,
            alreadyVerified: result.alreadyVerified,
            message: result.alreadyVerified
                ? "Payment was already verified"
                : "Payment verified successfully",
            payment: result.payment,
            booking: result.booking,
        });
    } catch (error) {
        if (error?.code === "BOOKING_NOT_ELIGIBLE") {
            return res.status(409).json({ message: error.message });
        }
        return handleStripeError(res, error, "Failed to verify checkout payment");
    }
}

// Managers must never receive the customer's email address, even though they
// are authorized to view payment status for their own bookings.
function paymentForActor(payment, role) {
    if (!payment || role !== "manager") return payment;
    const rest = { ...payment };
    delete rest.customerEmail;
    return rest;
}

function bookingPaymentStatusBody(booking, payment, role) {
    return {
        booking: {
            _id: String(booking._id),
            status: booking.status,
            paymentStatus: booking.paymentStatus,
            totalAmount: booking.totalAmount,
            pricePerPerson: booking.pricePerPerson,
            guestCount: booking.guestCount,
            currency: booking.currency || "USD",
        },
        payment: paymentForActor(payment, role) || null,
    };
}

export async function getBookingPaymentStatus(req, res) {
    try {
        const { bookingId } = req.params;
        if (!isValidId(bookingId)) {
            return res.status(404).json({ message: "Booking not found" });
        }

        const booking = await getBookingByIdFromDB(bookingId);
        if (!booking) {
            return res.status(404).json({ message: "Booking not found" });
        }

        const actorId = userIdOf(req);
        const role = req.user.role;
        const authorized =
            role === "admin" ||
            (role === "customer" && booking.customerId === actorId) ||
            (role === "manager" && booking.managerId === actorId);
        if (!authorized) {
            return res.status(404).json({ message: "Booking not found" });
        }

        const payment =
            (await getPaidPaymentByBookingIdFromDB(bookingId)) ||
            (await getLatestPaymentByBookingIdFromDB(bookingId));

        // Read-only: this GET never mutates state. State-changing reconciliation
        // with Stripe lives in POST /payments/booking/:bookingId/sync below.
        return res.status(200).json(bookingPaymentStatusBody(booking, payment, role));
    } catch (error) {
        return res.status(500).json({ message: "Failed to fetch booking payment status", error: error.message });
    }
}

/**
 * POST /payments/booking/:bookingId/sync — explicit, authorized reconciliation
 * of a pending Stripe Checkout Session with MongoDB (the state-changing half
 * of the formerly side-effecting GET status endpoint). Response shape matches
 * GET /payments/booking/:bookingId/status for API compatibility. Authorized
 * actors: the owning customer, the booking's manager, or an Admin (uniform 404
 * otherwise). Expired/missing sessions mark the pending attempt failed; a
 * complete+paid session is finalized through the same verified path as
 * checkout-verify (idempotent, amount/currency checked in minor units).
 */
export async function syncBookingPayment(req, res) {
    try {
        const { bookingId } = req.params;
        if (!isValidId(bookingId)) {
            return res.status(404).json({ message: "Booking not found" });
        }

        const booking = await getBookingByIdFromDB(bookingId);
        if (!booking) {
            return res.status(404).json({ message: "Booking not found" });
        }

        const actorId = userIdOf(req);
        const role = req.user.role;
        const authorized =
            role === "admin" ||
            (role === "customer" && booking.customerId === actorId) ||
            (role === "manager" && booking.managerId === actorId);
        if (!authorized) {
            return res.status(404).json({ message: "Booking not found" });
        }

        let payment =
            (await getPaidPaymentByBookingIdFromDB(bookingId)) ||
            (await getLatestPaymentByBookingIdFromDB(bookingId));

        if (
            booking.status === "completed" &&
            booking.paymentStatus !== "paid" &&
            payment?.paymentStatus === "pending" &&
            payment.stripeCheckoutSessionId
        ) {
            const stripe = getStripeClient();
            let session;
            try {
                session = await stripe.checkout.sessions.retrieve(payment.stripeCheckoutSessionId);
            } catch (err) {
                if (err?.code === "resource_missing") {
                    await markPendingPaymentFailedInDB(
                        String(payment._id),
                        "expired",
                        "Checkout session not found on Stripe"
                    );
                    payment = await getPaymentByIdFromDB(String(payment._id));
                    return res.status(200).json(bookingPaymentStatusBody(booking, payment, role));
                }
                return handleStripeError(res, err, "Unable to sync payment status with Stripe");
            }

            if (session.status === "expired") {
                await markPendingPaymentFailedInDB(
                    String(payment._id),
                    session.payment_status || "expired",
                    "Checkout session expired"
                );
                payment = await getPaymentByIdFromDB(String(payment._id));
            } else if (session.status === "complete" && session.payment_status === "paid") {
                const syncRes = await verifyAndFinalizeSession({
                    stripe,
                    sessionId: session.id,
                    customerId: booking.customerId,
                    fallbackEmail: payment.customerEmail,
                });
                if (syncRes.stripeError) {
                    return handleStripeError(res, syncRes.stripeError, "Unable to sync payment status with Stripe");
                }
                if (syncRes.errorStatus) {
                    return res.status(syncRes.errorStatus).json({ message: syncRes.errorMessage });
                }
                if (syncRes.ok) {
                    payment = syncRes.payment;
                    booking.paymentStatus = "paid";
                }
            }
        }

        return res.status(200).json(bookingPaymentStatusBody(booking, payment, role));
    } catch (error) {
        if (error?.code === "BOOKING_NOT_ELIGIBLE") {
            return res.status(409).json({ message: error.message });
        }
        return handleStripeError(res, error, "Failed to sync booking payment status");
    }
}

// ---------------- Role Payment History (Phase 9) ----------------

export async function getMyPayments(req, res) {
    try {
        const { data: paging, error } = parsePagination(req.query);
        if (error) return res.status(400).json({ message: error });

        const { paymentStatus } = req.query;
        if (paymentStatus !== undefined && !PAYMENT_STATUSES.includes(paymentStatus)) {
            return res.status(400).json({ message: "Invalid payment status filter" });
        }

        const filter = { customerId: userIdOf(req) };
        if (paymentStatus) filter.paymentStatus = paymentStatus;

        const [total, payments] = await Promise.all([
            countPaymentsFromDB(filter),
            getPaymentsFromDB(filter, paging.skip, paging.limit),
        ]);

        res.status(200).json({
            data: await enrichPaymentsForList(payments, {
                includeCustomer: false,
                includeManager: true,
                includeCustomerEmail: true,
            }),
            pagination: {
                page: paging.page,
                limit: paging.limit,
                total,
                totalPages: Math.ceil(total / paging.limit) || 0,
            },
        });
    } catch (error) {
        res.status(500).json({ message: "Failed to fetch your payments", error: error.message });
    }
}

export async function getManagerPayments(req, res) {
    try {
        const { data: paging, error } = parsePagination(req.query);
        if (error) return res.status(400).json({ message: error });

        const { paymentStatus } = req.query;
        if (paymentStatus !== undefined && !PAYMENT_STATUSES.includes(paymentStatus)) {
            return res.status(400).json({ message: "Invalid payment status filter" });
        }

        const filter = { managerId: userIdOf(req) };
        if (paymentStatus) filter.paymentStatus = paymentStatus;

        const [total, payments] = await Promise.all([
            countPaymentsFromDB(filter),
            getPaymentsFromDB(filter, paging.skip, paging.limit),
        ]);

        res.status(200).json({
            data: await enrichPaymentsForList(payments, { includeCustomer: true, includeManager: false }),
            pagination: {
                page: paging.page,
                limit: paging.limit,
                total,
                totalPages: Math.ceil(total / paging.limit) || 0,
            },
        });
    } catch (error) {
        res.status(500).json({ message: "Failed to fetch manager payments", error: error.message });
    }
}

// ---------------- Admin Transaction Ledger (Phase 8, preserved) ----------------

export async function getAdminTransactions(req, res) {
    try {
        const { data: paging, error } = parsePagination(req.query);
        if (error) return res.status(400).json({ message: error });

        const { paymentStatus, search = "" } = req.query;
        if (paymentStatus !== undefined && !PAYMENT_STATUSES.includes(paymentStatus)) {
            return res.status(400).json({ message: "Invalid payment status filter" });
        }

        const filter = {};
        if (paymentStatus) filter.paymentStatus = paymentStatus;
        if (search) {
            const pattern = new RegExp(
                String(search).trim().slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
                "i"
            );
            filter.$or = [
                { bookingId: pattern },
                { customerId: pattern },
                { managerId: pattern },
                { stripePaymentIntentId: pattern },
                { stripeCheckoutSessionId: pattern },
            ];
        }

        const [total, payments] = await Promise.all([
            countPaymentsFromDB(filter),
            getPaymentsFromDB(filter, paging.skip, paging.limit),
        ]);

        res.status(200).json({
            data: await enrichPaymentsForList(payments, {
                includeCustomer: true,
                includeManager: true,
                includeCustomerEmail: true,
            }),
            pagination: {
                page: paging.page,
                limit: paging.limit,
                total,
                totalPages: Math.ceil(total / paging.limit) || 0,
            },
        });
    } catch (error) {
        res.status(500).json({ message: "Failed to fetch transactions", error: error.message });
    }
}

export async function getAdminTransactionById(req, res) {
    try {
        const { id } = req.params;
        if (!isValidId(id)) {
            return res.status(404).json({ message: "Transaction not found" });
        }
        const payment = await getPaymentByIdFromDB(id);
        if (!payment) {
            return res.status(404).json({ message: "Transaction not found" });
        }
        const [enriched] = await enrichPaymentsForList([payment], {
            includeCustomer: true,
            includeManager: true,
            includeCustomerEmail: true,
        });
        res.status(200).json(enriched);
    } catch (error) {
        res.status(500).json({ message: "Failed to fetch transaction", error: error.message });
    }
}
