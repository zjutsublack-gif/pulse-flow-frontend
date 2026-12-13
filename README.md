# Pulse Flow frontend

React and Vite for Vercel. The browser uses Firebase Auth and Firestore `(default)` directly. Gmail API requests, Gemini, and WhatsApp go to the Railway backend.

## Deploy on Vercel

1. Import this repository using the Vite preset and repository root. Vercel builds with `npm run build` and publishes `dist`.
2. Add `VITE_API_URL=https://YOUR-SERVICE.up.railway.app` to Production and deploy. Redeploy after changing it because Vite reads it during the build.
3. Add the production Vercel hostname to Firebase Authentication → Settings → Authorized domains. Enable Google sign-in in the same Firebase project.
4. Add the full Vercel origin to the Railway `FRONTEND_ORIGINS` variable. Use the same Firebase user whose UID is configured on Railway.
5. Sign in and test a CSV import, Gmail inbox, Gemini personalization, and WhatsApp pairing. WhatsApp events connect directly to Railway over WSS.

For local development, use Node.js 24, copy `.env.example` to `.env.local`, run `npm ci` and `npm run dev`. Run the backend on port 3000. Keep preview origins explicit in both Firebase and Railway if you use preview deployments.

Backend repository: https://github.com/zjutsublack-gif/pulse-flow-backend
