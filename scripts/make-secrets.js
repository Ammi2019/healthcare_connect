// Prints fresh random secrets to paste into .env:  node scripts/make-secrets.js
const crypto = require('crypto');
console.log('JWT_SECRET=' + crypto.randomBytes(48).toString('base64url'));
console.log('DATA_ENCRYPTION_KEY=' + crypto.randomBytes(32).toString('base64'));
console.log('\nKeep these secret. Changing DATA_ENCRYPTION_KEY later makes stored national ID numbers unreadable.');
