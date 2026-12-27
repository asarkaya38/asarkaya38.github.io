# Household ledger sync setup

Use a dedicated Firebase project so the household ledger can have its own access rules. Enable email/password authentication and create one account for each person. Create a Realtime Database in locked mode.

In the database Rules tab, replace BOTH placeholders with the two accounts' Firebase Authentication user UIDs. Publish these rules. The database accepts an encrypted envelope only at the ledger path and denies other reads and writes.

```json
{
  "rules": {
    ".read": false,
    ".write": false,
    "household-ledger-2027": {
      ".read": "auth != null && (auth.uid === 'FIRST_UID' || auth.uid === 'SECOND_UID')",
      ".write": "auth != null && (auth.uid === 'FIRST_UID' || auth.uid === 'SECOND_UID') && newData.exists()",
      ".validate": "newData.hasChildren(['v', 'iv', 'ct'])",
      "v": { ".validate": "newData.val() === 1" },
      "iv": { ".validate": "newData.isString() && newData.val().length === 16" },
      "ct": { ".validate": "newData.isString()" },
      "$other": { ".validate": false }
    }
  }
}
```

In the ledger, open **Settings → Shared ledger → Connect this device**. Enter the database HTTPS URL, the Firebase project Web API key, and that person's Firebase email and password. Repeat on the second device. In Settings, save each device's author name. The app pushes changes after saving and checks for incoming edits while open. Each browser keeps its encrypted local copy for offline use.

The database URL, account credentials, and household member names belong outside this repo. The browser uses the ledger password to unlock the local encryption key and the Firebase account to authenticate access to the shared ciphertext. The Firebase account password is sent to Firebase Authentication at sign-in and is never saved by the app.

[Firebase Authentication setup](https://firebase.google.com/docs/auth/web/password-auth)
[Realtime Database security rules](https://firebase.google.com/docs/database/security)
