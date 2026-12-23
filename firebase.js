const fs = require("fs");
const admin = require("firebase-admin");

function loadServiceAccount() {
  if (process.env.FIREBASE_SERVICE_ACCOUNT) {
    const sa = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
    if (sa.private_key) sa.private_key = sa.private_key.replace(/\\n/g, "\n");
    return sa;
  }
  const path =
    process.env.FIREBASE_SERVICE_ACCOUNT_FILE ||
    "/etc/secrets/serviceAccountKey.json";
  const sa = JSON.parse(fs.readFileSync(path, "utf8"));
  if (sa.private_key) sa.private_key = sa.private_key.replace(/\\n/g, "\n");
  return sa;
}

if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.cert(loadServiceAccount())
  });
}

const db = admin.firestore();

module.exports = { admin, db };
