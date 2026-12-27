# Household ledger sync

The ledger uses Google sign-in and a separate path in the existing Firebase Realtime Database. The project stays on Spark with billing disabled. Each household member opens **Settings → Connect with Google** and chooses their own account once per browser. The app remembers the connection in encrypted browser storage and uses the account to label new entries.

The ledger sends encrypted entries after a save and checks for incoming changes while open. Offline edits stay on the device until the connection returns. **Settings → Disconnect** removes the saved session on that browser. Locking the ledger hides its data and requires the shared ledger password to unlock a device again.

## Configure a deployment

1. Register a Firebase Web App, enable Google sign-in, and authorize the deployed site's domain. Preserve existing providers and authorized domains.
2. Add a separate `household-ledger-2027` branch to the database rules. Keep the existing trip branches and root access rules. Allow reads and writes on the ledger branch only if the Firebase token uses `google.com`, the email is verified, and the email is one of the two household accounts. Validate the version, IV, and ciphertext fields and reject extra fields.
3. In the ignored ledger seed, set `firebase` to the Firebase Web App configuration, including `databaseURL`, and set `syncMembers` to the lowercase email-to-profile mapping. Re-encrypt with `tools/encrypt-ledger.cjs` using the existing ledger password and salt.
4. Verify anonymous requests to the ledger path fail, both household identities can exchange encrypted edits, and the previously deployed trip rules match.

Do not put account addresses, access tokens, or plaintext ledger data in Git. Firebase Auth controls who can access the shared ciphertext. The ledger password unlocks the data encryption key on each device.

[Firebase Google sign-in](https://firebase.google.com/docs/auth/web/google-signin)
[Realtime Database security rules](https://firebase.google.com/docs/database/security)
