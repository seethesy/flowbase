/// <reference types="node" />
import { createServer } from "node:http";
import { GMAIL_SCOPE } from "./gmail.ts";

// One-time helper: run it on your own computer to let the collector read
// the lead mailbox. It prints a Google sign-in link; sign in as the mailbox that
// receives the lead emails and allow read-only Gmail access. It then prints the
// refresh token to store as the ops repo secret COLLECTOR_GMAIL_REFRESH_TOKEN.
// Nothing is saved to disk.
//
//   COLLECTOR_GMAIL_CLIENT_ID=… COLLECTOR_GMAIL_CLIENT_SECRET=… \
//     node --experimental-strip-types collector/src/email/authorize.ts
//
// The OAuth client must be a "Desktop app" client, which accepts this loopback
// address as its redirect.
const clientId = process.env.COLLECTOR_GMAIL_CLIENT_ID?.trim();
const clientSecret = process.env.COLLECTOR_GMAIL_CLIENT_SECRET?.trim();
if (!clientId || !clientSecret) {
  console.error(
    "Set COLLECTOR_GMAIL_CLIENT_ID and COLLECTOR_GMAIL_CLIENT_SECRET (from the Google Cloud OAuth client) first.",
  );
  process.exit(1);
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  const code = url.searchParams.get("code");
  const error = url.searchParams.get("error");
  if (!code && !error) {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
  if (error) {
    response.end(`Google answered: ${error}. You can close this tab.`);
    console.error(`Authorization failed: ${error}`);
    server.close();
    process.exitCode = 1;
    return;
  }
  const token = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code: code ?? "",
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri(),
      grant_type: "authorization_code",
    }),
  });
  const body = (await token.json()) as { refresh_token?: string; error?: string };
  if (!body.refresh_token) {
    response.end("No refresh token came back. See the terminal. You can close this tab.");
    console.error(`No refresh token (${body.error ?? token.status}). Run the helper again.`);
    process.exitCode = 1;
  } else {
    response.end("Done. Go back to the terminal. You can close this tab.");
    console.log("\nStore this as the ops repo secret COLLECTOR_GMAIL_REFRESH_TOKEN:\n");
    console.log(body.refresh_token);
    console.log("");
  }
  server.close();
});

const redirectUri = () => {
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return `http://127.0.0.1:${port}`;
};

server.listen(0, "127.0.0.1", () => {
  const consent = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  consent.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri(),
    response_type: "code",
    scope: GMAIL_SCOPE,
    access_type: "offline",
    // Always returns a refresh token, even if this client was allowed before.
    prompt: "consent",
  }).toString();
  console.log("Open this link, sign in as the lead mailbox and allow read-only access:\n");
  console.log(consent.href);
});
