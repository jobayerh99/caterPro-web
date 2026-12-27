// import express from 'express';
// import cors from 'cors'
// import 'dotenv/config'
// import { MongoClient } from 'mongodb';


// const app = express();
// const port = process.env.PORT || 5000

// app.use(express.json());
// app.use(cors());

// const client = new MongoClient(`mongodb+srv://${process.env.DB_USER}:${process.env.DB_PASSWORD}@cluster0.7djuifb.mongodb.net/`);

// export async function connectToMongoDB() {
//     try {
//         await client.connect();
//         console.log("You successfully connected to MongoDB!");
//         return client;
//     } catch (err) {
//         console.dir(err);
//     }
// }

// const connectedClient = await connectToMongoDB()

// app.get('/', (req, res) => {
//     res.send('cater pro is providing')
// })

// app.listen(port, () => {
//     console.log(`cater pro is providing ${port}`);
// })