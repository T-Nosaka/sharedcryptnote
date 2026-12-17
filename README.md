
## SharedCryptNote
SharedCryptNote is a secure, web-based encrypted note-taking application. It uses SNC1 (AES-256-GCM + scrypt) encryption by default, with legacy Blowfish (Tombo-compatible BF01) read support, to securely store your notes and manages them efficiently within a file system. It is also compatible with the Android application "SharedKeyMemo," ensuring a seamless note-taking experience across your devices.

https://play.google.com/store/apps/details?id=org.dwmedia.sharedkeymemo

![](./screenshot1.png)

## Live Demo

Try it without deploying anything: https://sharedcryptnote-production.up.railway.app/

This is a public demo instance. All data is wiped periodically, so do not
store anything important there. Register SSH keys at your own risk.
For real use, deploy your own instance (see below).

## Key Features
Strong Encryption

Uses SNC1 (AES-256-GCM + scrypt) by default, with legacy BF01 (Blowfish, Tombo compatible) read support, to keep your notes safe and secure.

Google Account Integration

Easily log in using your existing Google account.

Git Version Control

Each note is managed with Git, allowing you to track changes and revert to previous versions.

Multi-Device Compatibility

Compatible with the Android app SharedKeyMemo, enabling you to share and edit the same notes between your PC and smartphone.

Local Repositories and Remotes

You can also create a repository locally on the server (git init) without an external Git host.
A local-only repository lives only in the server volume, so backing up that volume is your responsibility,
and it cannot be shared with the Android app.

A local repository can be connected to a remote later from the repository screen
(add / update / delete the `origin` remote, with an optional SSH key).
The first push creates the branch on the remote and sets up tracking automatically.
Removing the remote returns the repository to local-only.

Local repositories are created with `main` as the initial branch, and the first push
creates `main` on the remote. The remote is expected to be an empty repository:
if it already has its own history, clone it instead of connecting a local repository to it.

If you host the remote yourself, create a bare repository on the server first:

```bash
git init --bare -b main ~/gitfs/mynotes.git
```

Then add it as a remote with an SSH URL such as
`user@your-server.example.com:gitfs/mynotes.git` (relative to the home directory)
together with an SSH key whose public key is registered on that server.

Note that a bare repository created without `-b main` keeps `master` as its HEAD.
Pushing `main` to it works, but a plain `git clone` then checks out the nonexistent
`master` branch and looks empty. SharedCryptNote detects this on clone and switches
to the existing remote branch automatically. For other Git clients, point the bare
repository's HEAD at the pushed branch:

```bash
git -C ~/gitfs/mynotes.git symbolic-ref HEAD refs/heads/main
```

Tech Stack
Frontend: Next.js

Encryption: SNC1 (AES-256-GCM + scrypt, default) / BF01 legacy (Blowfish, Tombo compatible)

Version Control: Git

Authentication: Google Account Integration

## Google AUTH
.env.local
```bash
# NextAuth.js のセッションを暗号化するための秘密鍵です。任意の文字列で構いません。
NEXTAUTH_SECRET=UUID

# Google Cloud Platform で取得した Client ID
GOOGLE_CLIENT_ID=

# Google Cloud Platform で取得した Client Secret
GOOGLE_CLIENT_SECRET=

# Callback URL (http://localhost:3000/api/auth/callback/google)
NEXTAUTH_URL=https://sharednote.hoge.com
```

## Allow Users (ALLOWUSERS)
Restrict which Google accounts can sign in, using an allowlist.

- Set the `ALLOWUSERS` environment variable to the path of a JSON file listing allowed email addresses.
- When unset: no restriction (any Google account can sign in, as before).
- When set: only the listed addresses can sign in and use the APIs. Any other address is rejected at sign-in.
- Addresses are normalized with trim + lowercasing before comparison.
- Fail-closed: if the file is missing, unreadable, or contains broken JSON, everyone is rejected.
- New sign-ins are blocked in the `signIn` callback, and existing sessions are blocked with 403 in every API route.
- The file is reloaded when its mtime changes, so no restart is needed after editing.

```bash
# Add to .env.local
ALLOWUSERS=/git-repos/allowusers.json
```

JSON format (a plain array, or an object with a `users` / `allowedUsers` / `allowUsers` / `emails` key):

```json
[
  "you@example.com",
  "family@example.com"
]
```

```json
{ "users": ["you@example.com"] }
```

Setup example:

```bash
cat > /git-repos/allowusers.json <<EOF
[
  "you@example.com"
]
EOF
echo "ALLOWUSERS=/git-repos/allowusers.json" >> .env.local
npm run build
```

Note: `allowusers.json` in this repository is only a dummy sample (contains `your-email@gmail.com`). Replace it with your real address before use. If you do not want to push real addresses to Git, consider adding it to `.gitignore` or deploying it only on the server.

## Encryption (.chi: SNC1 / BF01 dual-format, end-to-end)

Encryption and decryption happen **in the browser** (end-to-end encryption):
the password and plaintext never leave the client, and the server only
stores/transfers ciphertext (base64) plus git data. SNC1 uses WebCrypto
AES-256-GCM with scrypt from `@noble/hashes` (WebCrypto has no scrypt);
BF01 uses the bundled pure-TypeScript Blowfish implementation.
The file formats are unchanged, so existing files and the Android app
(SharedKeyMemo) remain compatible.

Note the inherent limit of web E2EE: the JavaScript itself is served by the
server, so a malicious server could serve tampered code. What E2EE does
protect against is server compromise / logs / memory disclosure revealing
passwords or plaintext. File names, sizes, git history, and the SSH keys in
`info.json` remain visible to the server.

`.chi` keeps its extension; the format is detected by the first 4 bytes (magic).

- `SNC1` (`53 4E 43 31`): new format, default for writes.
- `BF01` (`42 46 30 31`): legacy Tombo-compatible format, still readable.
- `.txt` files are never magic-detected.

### SNC1 layout

```
magic "SNC1" 4B | ver 0x01 1B | kdfId 0x01=scrypt 1B
| N u32BE 4B (=16384) | r u32BE 4B (=8) | p u32BE 4B (=1)
| salt 16B | nonce 12B | ciphertext (variable) | GCM tag 16B
```

- Header is 46B total and is used as AAD for AES-256-GCM.
- Key: `scrypt(password, salt, N=16384, r=8, p=1, 32B, maxmem 32MB)` -> `AES-256-GCM` (256-bit key, 96-bit nonce).
- Plaintext is the raw file bytes, same as the BF01 path.
- `salt` / `nonce` use `crypto.getRandomValues` (CSPRNG), so the same plaintext encrypts differently each time.
- Tampering with the header, body, or tag fails decryption (returns invalid-password).

### BF01 legacy (Tombo compatible)

Blowfish-CBC with fixed IV `BLOWFISH`, MD5-based key (`MD5(password)`), MD5-embedded integrity check.
Hardened in Phase0 (still legacy, use SNC1 for new files):

- Random padding uses `crypto.getRandomValues` (was `Math.random()`).
- MD5 comparison is constant-time (was non-constant-time compare).
- Use `bf01` writes only when Android SharedKeyMemo / Tombo compatibility is required.

### Write mode

Default write mode is `NEXT_PUBLIC_CRYPTO_DEFAULT_MODE` (`snc1` | `bf01`,
default `snc1`), read by the browser bundle at build time.
Invalid values fall back to `snc1`.

```bash
# Add to .env.local (default is snc1 when unset; rebuild after changing)
NEXT_PUBLIC_CRYPTO_DEFAULT_MODE=snc1
```

### Password policy (enforced in the browser)

- Minimum length via env: `NEXT_PUBLIC_CRYPTO_PASSWORD_MIN_LENGTH` (browser, build time).
- Hard floor 4, default 8, cap 64. Out-of-range or invalid values fall back (`<4` -> `4`, `>64` -> `64`, unparsable -> `8`).
- Example: existing 4-char passwords keep working with `NEXT_PUBLIC_CRYPTO_PASSWORD_MIN_LENGTH=4`. New deployments should use `8` or higher.
- NOTE: changing `NEXT_PUBLIC_*` requires `npm run build` (it is inlined at build time).
- Printable ASCII only: `^[\x20-\x7E]*$`. Full-width / non-ASCII (e.g. JA chars, e-acute) is rejected in the browser.
- UI (`filelistcontents.tsx`) enforces the same minimum via `getPasswordMinLength()`.

### API

- `POST /api/file-content/get`: for `.chi` (or `raw: true`) returns the raw
  bytes as `contentBase64`; the browser decrypts. No password is accepted.
- `POST /api/file-content/put`: for `.chi` (or `raw: true`) accepts
  `contentBase64` (ciphertext encrypted in the browser) and writes it as-is.
- Encrypt/decrypt conversion (.txt <-> .chi) is composed client-side from
  raw get/put/delete; there are no server-side encrypt/decrypt endpoints.

### UI

- `.chi` editor header (`fileedit.tsx`) shows a badge only for encrypted files: green `SNC1` for new files, amber `BF01 (legacy)` for old files.
- Implementation: `src/app/lib/clientcrypto.ts` (browser-only) plus `src/app/lib/tombo_crypto.ts` / `md5.ts`. Shared settings (`SncWriteMode` / `getDefaultWriteMode` / `isAsciiPassword` / `getPasswordMinLength`) live in `src/app/utils/constants.ts`.

## Internationalization (ja / en)

The UI is localized with [next-intl](https://next-intl.dev/) in Japanese and
English. Use the language selector in the header to switch; the choice is
stored in a `locale` cookie. On first visit the locale comes from the
browser language (Japanese -> `ja`, anything else -> `en`). Message catalogs
live in `messages/ja.json` and `messages/en.json`; add a locale by adding a
catalog and extending `src/i18n/config.ts`.

## Deploy without your own server (Fly.io / Railway)

`Dockerfile.deploy` is a production image for container platforms; all
configuration comes from environment variables (see `env.sample`), and
repository data must live on a persistent volume mounted at `/git-repos`.

Before deploying, create a Google OAuth client (Web application) in Google
Cloud Console and add `<your-url>/api/auth/callback/google` as an authorized
redirect URI.

### Fly.io

Either deploy from GitHub in the Fly.io dashboard (it reads `fly.toml`
and creates the `git_repos` volume automatically), or use flyctl:

```sh
fly launch --copy-config --no-deploy   # pick an app name and region
fly volumes create git_repos --size 1
fly secrets set NEXTAUTH_SECRET=$(openssl rand -hex 32) \
  GOOGLE_CLIENT_ID=... GOOGLE_CLIENT_SECRET=... \
  NEXTAUTH_URL=https://<your-app>.fly.dev
fly deploy
```

Set the `PORT` secret to `8080` when using the dashboard GitHub deploy.

### Railway

Create a project from this GitHub repository (Railway reads `railway.json`
and builds `Dockerfile.deploy`), add a volume mounted at `/git-repos`, set
the same environment variables, and generate a domain. Set `NEXTAUTH_URL`
to that domain. Railway injects `PORT=8080`, so set the domain target port
to 8080 (the app listens on `$PORT`).

For a public demo instance, set `DEMO_MODE=1`: a banner warns visitors
and all user data under `/git-repos` is wiped every
`DEMO_WIPE_INTERVAL_HOURS` hours (default 24). Never enable this on a
production instance.

Optionally set `ALLOWUSERSENV` to a comma-separated list of Google account
emails (or a JSON array) to restrict who can sign in. No file is needed
on deploy platforms. (`ALLOWUSERS` remains the JSON file path variant for
self-hosting; `ALLOWUSERSENV` takes precedence.)

## Docker

It's easy to build with Docker.
Just get Google authentication and create a .env.local file.
Then it should be easy to start.

```bash
mkdir sharedcryptnote
cp Dockerfile sharedcryptnote/.
cp docker-compose.yml sharedcryptnote/.
cd sharedcryptnote
vi .env.local
docker compose up
```

## Getting Started
First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

