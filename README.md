# Pandrium Pay Engine

A single-page web app for a small studio: it tracks client project work and computes **fair pay**
using a transparent monthly waterfall. It runs as **static files on GitHub Pages**, and the repo
owner can **edit the data in the browser and commit it back to the repo** via the GitHub API.

No framework, no build step, no npm. Just `index.html`, `app.js`, `data.json`.

---

## The pay model

Two tiers of people:

- **Founders** are never paid as contractors. They split the monthly **profit residual equally**.
- **Contractors** are paid for **approved** work by one of three bases:
  - **Hourly** → `qty × hourly rate`
  - **Per-deliverable** → `qty × deliverable rate`
  - **Retainer** → a flat monthly amount (log exactly one row per month)

A row pays `0` if it isn't approved (`approved = "Y"`) or if the person is a Founder.

**Monthly waterfall** (a month is the first 7 characters of the ISO date, `YYYY-MM`):

1. `revenue` = sum of **received** for the month
2. `costs` = sum of cost **amounts** for the month
3. `contractorPay` = sum of contractor pay for the month
4. `operatingCash = revenue − costs − contractorPay`
5. `reserve = reservePct × max(0, operatingCash)`
6. `founderPool = operatingCash − reserve`
7. `perFounder = founderPool ÷ number of Founders`
8. status = **Buffer draw** if `operatingCash < 0`, otherwise **OK**

The principle: **contractors are paid before founders take anything; founders absorb the
variability.** The dashboard's waterfall bar shows exactly how every ₹100 of received revenue is
split across costs → contractor pay → reserve → founder pool.

---

## Deploy in 5 steps

1. **Add the files** (`index.html`, `app.js`, `data.json`, `README.md`) to the root of a GitHub repo.
2. In the repo: **Settings → Pages →** "Build and deployment" → Source = **Deploy from a branch**,
   pick your branch (e.g. `main`) and folder **`/ (root)`**, then Save.
3. Wait for the build, then **open the URL** GitHub gives you
   (`https://<owner>.github.io/<repo>/`). The app loads `data.json` and renders.
4. Create a **fine-grained personal access token** scoped to **this one repository** with
   **Repository permissions → Contents: Read and write**
   (GitHub → Settings → Developer settings → Fine-grained tokens).
5. In the app, open **Settings**, fill in **owner / repo / branch / path** and paste the **token**,
   then **Save connection**. You can now edit data and click **Save to GitHub**.

---

## How edit-and-commit-back works

A GitHub Pages site is just static files — it has no server to write to. To persist edits, the app
talks directly to the **GitHub Contents API** from your browser:

- **On load** it `fetch`es `./data.json` (public, no auth). If that ever fails it falls back to an
  identical seed baked into `app.js`.
- **On save** it calls
  `GET /repos/{owner}/{repo}/contents/{path}?ref={branch}` to read the file's current `sha`
  (a `404` means "new file"), then `PUT`s the same endpoint with the new content (pretty-printed
  JSON, base64-encoded UTF-8 so the ₹ symbol survives), the commit `message`, the `branch`, and the
  `sha`. GitHub commits it; Pages rebuilds within a minute or so.

That commit is the only thing that needs the token — reading the public file does not.

While you have unsaved edits the app keeps a **local draft** in `localStorage`, shows an
**"Unsaved changes"** badge, offers **Discard local changes**, and warns you before you close the tab.

---

## Token security

- The token lives **only in your browser** (`localStorage` on the device you typed it on). It is
  **never** written into `data.json` or committed to the repo.
- Use a **fine-grained token scoped to this single repo** with only **Contents: read & write** —
  nothing else. Give it a short expiry.
- It is **revocable** at any time in GitHub Developer settings; revoke it if it leaks.
- **Don't enter it on shared or public machines.** Anyone with access to that browser profile could
  read it.

---

## Limitations

- **Single editor / last-write-wins.** There is no merge or locking. If two people edit at once, the
  later save overwrites the earlier one. (The app surfaces a `409` conflict if the file changed
  underneath it — reload and retry.)
- **A public Pages site means `data.json` is publicly readable.** Anyone can fetch your pay data. If
  you need privacy, use a **private repo with a git-based CMS** or a small backend instead of a
  public static page.
- **Not legal, tax, or accounting advice.** It's a calculator for a pay convention you choose; verify
  figures before paying anyone.

---

## Files

| File | Purpose |
|------|---------|
| `index.html` | Markup + all CSS |
| `app.js` | All logic: pay model, views, GitHub save |
| `data.json` | The editable data store (source of truth) |
| `README.md` | This document |

## Data shape (`data.json`)

```json
{
  "settings": { "reservePct": 0.30, "bufferMonths": 1 },
  "people":   [{ "name": "", "role": "Founder|Contractor", "basis": "Equal|Hourly|Retainer|Per-deliverable", "hourly": 0, "retainer": 0, "deliverable": 0, "active": "Y|N" }],
  "projects": [{ "code": "", "client": "", "type": "Retainer|Project|Milestone", "value": 0, "status": "Active|Paused|Closed" }],
  "workLog":  [{ "date": "YYYY-MM-DD", "person": "<people.name>", "project": "<projects.code>", "qty": 0, "approved": "Y|N" }],
  "revenue":  [{ "date": "YYYY-MM-DD", "project": "<projects.code>", "invoiced": 0, "received": 0 }],
  "costs":    [{ "date": "YYYY-MM-DD", "project": "<projects.code>", "desc": "", "amount": 0 }]
}
```
