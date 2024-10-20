import { Hono } from 'hono'
import { handle } from '@hono/node-server/vercel'
import packageJSON from '../package.json' assert { type: "json" };
import { applicationDefault, initializeApp, cert } from "firebase-admin/app";
import { getFirestore, Timestamp, FieldValue, Filter } from 'firebase-admin/firestore';
import { v4 as uuidv4 } from 'uuid';
import crypto from 'crypto';
import path from 'path';
import hashDeviceKey from './src/hashDeviceKey';

path.join(process.cwd(), "./src/hashDeviceKey.ts");

export const config = {
  api: {
    bodyParser: false,
  },
}

const app = new Hono().basePath('/api')

const version = packageJSON.version

// Initialize Firebase
const firebaseApp = initializeApp({
  credential: cert({
    projectId: process.env.FIREBASE_PROJECT_ID,
    clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
    privateKey: process.env.FIREBASE_PRIVATE_KEY,
  }),
  projectId: process.env.FIREBASE_PROJECT_ID,
  databaseURL: process.env.FIREBASE_DATABASE_URL,
});

const db = getFirestore(firebaseApp);

app.get('/', (c) => {
  return c.json({ code: 200, version, message: `Lumisafe v${version.split('.')[0]} API. Access to it with a specific path or parameters.`, data: {} })
})

// Devices API

/**
 * Add a new device
 * POST /device
 */

app.post('/device', async (c) => {
  const { name, type, } = await c.req.parseBody()
  if (!name || !type) {
    return c.json({ code: 400, message: 'Missing parameters', data: {} })
  }
  const deviceId = uuidv4()
  const deviceRef = db.collection('devices').doc(deviceId)
  const deviceKey = crypto.randomBytes(16).toString('hex')
  await deviceRef.set({
    name,
    deviceId,
    type,
    deviceKey: hashDeviceKey(deviceKey),
    created_at: FieldValue.serverTimestamp(),
  })

  return c.json({ code: 200, message: 'Device added', data: {} })
})

export default handle(app)
