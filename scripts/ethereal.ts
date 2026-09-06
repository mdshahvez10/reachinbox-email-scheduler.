import nodemailer from "nodemailer";
// Explicit setup only: never provision new senders on application startup.
const account = await nodemailer.createTestAccount();
console.log(
  "Add these credentials in the dashboard sender settings. Do not commit or share them.",
);
console.log(
  JSON.stringify(
    { name: "Ethereal sender", email: account.user, password: account.pass },
    null,
    2,
  ),
);
