# app/ — Healthcare Connect mobile and web app

One **React Native** codebase, built with **Expo SDK 57**, that runs as:

- an **Android** app
- an **iPhone** app
- a **website** in any browser (phone, tablet or computer)

It covers **patients** and **health workers**. Verifier and administrator screens come later.

## Run it

You need the API running first (see the main [README](../README.md)), then:

```
cd ~/healthcare_connect
npm run db:reset && npm run demo:data     # optional: example practitioners and a patient
npm run dev                               # API on http://localhost:4000
```

Before starting the API for the **web** version, add the web address to `.env` in the project folder (not in `app/`), so the browser is allowed to call it:

```
CORS_ORIGINS=http://localhost:8081
```

In a second Terminal window:

```
cd ~/healthcare_connect/app
npm install
cp .env.example .env        # then check EXPO_PUBLIC_API_URL (see below)
npx expo start
```

The Expo window then lets you open the app:

| Press | Opens | `EXPO_PUBLIC_API_URL` |
| --- | --- | --- |
| `w` | in your web browser | `http://localhost:4000/api` |
| `i` | in the iPhone simulator (needs Xcode) | `http://localhost:4000/api` |
| `a` | in the Android emulator (needs Android Studio) | `http://10.0.2.2:4000/api` |
| scan the QR code | on **your own phone** with the *Expo Go* app | `http://<your Mac's Wi-Fi IP>:4000/api` (find it with `ipconfig getifaddr en0`) |

**Demo sign-in:** patient `0961000001`, password `Demo-pass-123`.

**"Cannot reach the server"?** The app shows the address it tried. Check three things:
1. The API is running (`npm run dev`).
2. `EXPO_PUBLIC_API_URL` in `app/.env` suits the device you're using (see the table above).
3. For the web version, `CORS_ORIGINS` in the project's `.env` includes `http://localhost:8081`. Restart the API after changing it.

### Why SDK 57 and not 58

Expo SDK 58 came out on 15 October 2026, but the **Expo Go** app in the App Store and Play Store still runs SDK 57; Expo says Expo Go for SDK 58 will follow "within a few weeks". A project on SDK 58 shows *"requires a newer version of Expo Go"*, so the app stays on SDK 57 for now. When the stores have Expo Go for SDK 58, upgrade with:

```
npx expo install expo@^58 --fix
```

## What the patient can do

| Tab or screen | What it does | API used |
| --- | --- | --- |
| Welcome, Sign in, Create account | Welcome open to every cadre; patient accounts with sex (female or male) and date of birth picked from a calendar | `/auth/*` |
| **Find care** | Practitioners (with their photo) near your location (or choose a town), filtered by distance, type and home visits | `/practitioners/nearby` |
| Practitioner | Profile and checks, free times for the next 14 days, book a clinic, home (pin your location) or tele visit | `/practitioners/:id`, `/slots`, `POST /bookings` |
| **My bookings** | Upcoming and past visits | `/bookings` |
| Booking | Status, practitioner's phone once confirmed, cancel with a reason | `/bookings/:id`, `/cancel` |
| **My file** | **Open my file, Download PDF and Share** at the top; approve or decline requests to open your file, see and withdraw who has access, health summary, visit records | `/my-file`, `/my-file/requests`, `/consents` |
| My health file | The whole file, read-only, with Download PDF, Share and Print at the top and the bottom | `/my-file`, `/my-file/export` |
| Visit record | The full signed assessment: triage, vitals, examination, diagnosis (ICD), plan | `/my-file` |
| Who opened my file | Every opening, change, download and share | `/my-file/access-log` |
| Share my file | Create a link (expiry and view limit), see links (including any an administrator made), revoke your own | `/my-file/shares` |
| Shared patient file | The page a share-link recipient opens in a browser; no sign-in | `/shared/:token` |
| **Account** | Your details, notifications, sign out | `/auth/me`, `/auth/notifications` |

## What a health worker can do

| Screen | What it does | API used |
| --- | --- | --- |
| Join as a health worker | Register with any cadre, council registration number and **email (required)** | `POST /auth/register/practitioner` |
| **Home** | Approved / bookable status, the to-do list before approval (each step opens the right screen), new requests, next visits | `/practitioner/profile`, `/bookings` |
| My documents | Upload practising licence (with expiry), NRC and other documents, **as a PDF or a photo taken with the camera**; see what the automatic reading found (matches your profile or not) and the verifier's decision | `/practitioner/credentials` |
| Confidentiality pledge | Read and sign the NMCZ or HPCZ pledge | `/practitioner/pledge` |
| My equipment | Checklist for the cadre: photo, serial number or calibration date, status | `/practitioner/equipment` |
| When I work | Weekly hours and visit length | `/practitioner/availability` |
| My public profile | **Profile photo** (take one with the front camera or choose one; required before approval, each new photo is checked by a verifier), about me, languages, fee, visit types, travel distance, base location | `/practitioner/profile`, `/practitioner/photo` |
| **Bookings** → booking | Confirm or decline; ask the patient for file access; check in and out (GPS for home visits); no-show; cancel; call; directions | `/bookings/:id/*` |
| **Patient record card** (from the booking) | The OPD Patient Record Card, adult or paediatric by age: observations, patient details, medical history (with the immunisation ticks for children), on examination, provisional diagnosis, investigations, management, the diagnosis box; WHO ETAT for children; save as draft, then sign | `/encounters/*` |
| Patient file | Once the patient approves, three tabs: **Details** (edit phone, address, landmarks, next of kin), **Health summary** (edit allergies, conditions, medicines and histories; shows who last changed it) and **Visits** (each with date, health worker and designation; continue your draft or correct your signed record). Recorded in the patient's access log | `/patients/:id/file`, `/patients/:id/details`, `/encounters/:id/amendments` |

**Demo health worker:** `0971000001` (Mary Banda, nurse), password `Demo-pass-123`.

## What a verifier or administrator can do

Administrators get the whole staff workspace (see `docs/ADMIN_GUIDE.md`); verifiers get **To review** and **Account** only.

| Screen | What it does | API used |
| --- | --- | --- |
| **Dashboard** (admin) | What needs attention and how the platform is used; tiles open the right screen | `/admin/overview` |
| **To review** | Health workers waiting, longest first, with how many documents, scan warnings and equipment items | `/verification/queue` |
| Review health worker | Profile; each document with a preview (photos) or Open (PDF), what the scanner read, QR code, scan again; check the council register or record what the council confirmed; approve (saying how it was confirmed), ask for more or reject; equipment; approve the profile | `/verification/*` |
| **Patients** (admin) | Find any patient; open the file (audited, patient told); PDF; create and revoke share links with a lawful basis | `/admin/patients/*`, `/admin/shares/*` |
| **Users** (admin) | All accounts by role and status; suspend, reactivate, deactivate with a reason; open review or file | `/admin/users` |
| **More** (admin) / **Account** | Audit log, districts and NRC codes, staff accounts; sign out | `/admin/audit`, `/admin/districts`, `/admin/staff` |

**Demo:** sign in as `admin@demo.zm` (password `Demo-pass-123`). Joseph Banda's licence photo (a sample image) is waiting.

## The patient's file is read-only for the patient

The patient can **read** their whole file (*My file → Open my file*), **download it as a PDF** (on a phone the PDF is made on the phone and the share sheet offers Save to Files, WhatsApp, email ...; on the web the print window's "Save as PDF"), **print** it, or **share** it with a secure link. They cannot edit it. Only a health worker they have authorised can add to it, and signed visit records can never be changed, only corrected by their author with an amendment.

## How the code is organised

```
app/
├── app.json              name, icons, permissions (location, camera), web output
├── .env.example          where the API is
└── src/
    ├── app/              one file per screen (Expo Router: the file path is the screen's address)
    │   ├── _layout.tsx   decides which screens exist: signed out / patient / health worker / reviewer
    │   ├── (auth)/       welcome, sign in, sign up
    │   ├── (tabs)/       patient tabs: Find care, My bookings, My file, Account
    │   ├── work/         health-worker area: (tabs) Home, Bookings, Account; booking, patient file,
    │   │                 documents, pledge, equipment, availability, profile, assessment/[id] (record card)
    │   ├── review/       staff workspace: (tabs) Dashboard, To review, Patients, Users, More;
    │   │                 practitioner/[id], patient/[id], audit, districts, staff
    │   ├── health-file.tsx   the patient's complete file, read-only
    │   ├── practitioner/[id].tsx, booking/[id].tsx, visit/[id].tsx
    │   ├── access-log.tsx, shares.tsx, notifications.tsx
    │   └── shared/[token].tsx   public page for share-link recipients
    ├── components/       VisitRecord (used by My file and the shared page), LocationPicker (province → district → town),
    │                     PractitionerPhoto (photo or initials), VisitList (visits with date, health worker, designation),
    │                     ScanResult (what the automatic reading of a document found)
    ├── lib/
    │   ├── api.ts        calls the API, sends the sign-in token, turns errors into messages per field
    │   ├── auth.tsx      who is signed in (useAuth)
    │   ├── storage.ts    keeps the token: secure storage on phones, browser storage on the web
    │   ├── useApi.ts     loads a screen's data and reloads it when you come back
    │   ├── format.ts     dates and times always in Zambian time; labels
    │   ├── recordCard.ts the OPD Patient Record Card's sections and labels (form, record view and PDF share them)
    │   ├── fileHtml.ts   the patient file as a printable page; fileExport.ts (.web.ts) makes the PDF, prints, shares
    │   ├── protectedFile.ts (.web.ts)  opens documents that need the sign-in token (reviewers)
    │   └── config.ts     API address
    └── ui/
        ├── theme.ts      colours (light and dark mode), spacing
        ├── components.tsx  Screen, Button, Field, Choice, Card, Badge, Notice ...
        ├── DateField.tsx   calendar date picker (.web.tsx for browsers)
        └── Select.tsx      searchable dropdown
```

**Design choices**

- **No UI library.** The app stays small on mobile data.
- **Dark mode** follows the phone's setting.
- **Where the patient lives is picked from dropdowns**: province, then district, then town (`ui/Select.tsx`, a searchable list that works the same on phones and the web). If the town is not listed, the patient types it and it is added for the next person. The district gives the patient number its ending, e.g. `HC000001-64` for Chingola.
- **Dates are picked from a calendar.** The system calendar is used on Android and iPhone (`@react-native-community/datetimepicker`), and the browser's own calendar on the web (`ui/DateField.web.tsx`).
- **Health-worker types come from the database** (`/reference/cadres`), so adding a cadre there shows it in the app with no code change.
- **Large touch targets** (48 px), screen-reader labels on every button, and a comfortable reading width on tablets and computers.
- **Times are always shown in Zambian time**, whatever the phone is set to.
- **Signing in uses the operating system's secure storage on phones.** On the web, the browser's storage is used, because secure storage doesn't exist there.

## Checks

```
npx tsc --noEmit                      # type-check
npx expo export --platform web        # build the website into dist/
```

The patient journey was tested in a real browser at phone and desktop sizes, in light and dark mode, against the API with demo data. It covered: sign in, find nearby, choose a slot, book, view bookings, approve a request, view a visit record, access log, create a share link and open it as the recipient.

## Building the real apps

Use EAS, Expo's cloud build service (no Xcode or Android Studio needed):

```
npx eas-cli@latest build --platform android   # .apk / .aab for the Play Store
npx eas-cli@latest build --platform ios       # needs an Apple Developer account
npx expo export --platform web                # website: upload dist/ to any static host
```

The app IDs are `zm.healthcareconnect.app`; change them in `app.json` before publishing if you prefer another.

## Next

- Adding dependants (a parent's children) and switching between them
- A map for the home-visit pin, instead of "use my current location"
