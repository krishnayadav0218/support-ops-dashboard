# Support Ops Dashboard (Frontend)

React + Vite project jisme `src/App.jsx` woh dashboard hai jo pehle Claude
artifact ke roop mein dikhaya gaya tha — ab yeh ek real, deployable website
hai jo aapke live backend (customer-support-ai-platform.onrender.com) se
data fetch karta hai.

## Local mein chalana

```bash
npm install
npm run dev
```

Browser mein http://localhost:5173 khulega.

## Production build

```bash
npm run build
```

`dist/` folder mein static files ban jaayengi — yeh koi bhi static hosting
(Render, Vercel, Netlify) serve kar sakta hai.

## Render pe deploy karna (backend ke saath same account)

1. Is `support_frontend` folder ko GitHub pe alag repo mein push karo
   (backend se alag repo rakhna better hai — dono independently deploy
   honge).
2. Render Dashboard -> New -> **Static Site** (Web Service nahi — yeh static
   HTML/JS/CSS serve karta hai, koi server nahi chahiye).
3. Settings:
   - Build Command: `npm install && npm run build`
   - Publish Directory: `dist`
4. Deploy karte hi ek URL milega jaisa
   `https://support-ops-dashboard.onrender.com` — yehi aapka live dashboard
   hai, backend se already connected.

## API URL badalna

Agar backend ka URL kabhi change ho (naya deploy, naya domain), to
`src/App.jsx` mein yeh line dhoondo aur update karo:

```js
const API_BASE = "https://customer-support-ai-platform.onrender.com";
```
