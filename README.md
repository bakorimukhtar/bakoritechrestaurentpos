# Bakori Tech Ltd — Restaurant POS

Professional offline-first **Restaurant Point of Sale** system built with the **Bakori Tech Ltd** monochrome design system, supporting both **Windows Desktop (Electron + SQLite)** and **Web / XAMPP (PHP + MySQL)**.

## Key Features
- **First-Time Business Registration & Branding:** Register restaurant profile, logo, and administrator account on first launch.
- **Full-Screen Distraction-Free Desktop Mode:** Starts in full-screen kiosk-ready mode (`F11` toggles windowed mode) with an **in-app touchscreen keyboard** (QWERTY, symbols, and automatic numeric keypad for prices/quantities).
- **Complete POS Modules:** Sales Console (Dine-In / Takeaway / Delivery, held orders, discounts, VAT, service charge, custom comma-separated payment methods, receipt printing), Tables & Floor Management, Menu & Categories Manager (with dish photo uploads), Transactions & Receipts, Full/Partial/Item Refunds, Sales & Performance Reports, dedicated A4 **Print / Download PDF** Report (`print-report.html`), and Settings (customizable receipt titles/notes/footer with live preview, staff roles, printers, and backups).
- **Offline Storage (`ProgramData`):** Desktop app stores its ACID SQLite (WAL) database, uploaded logos/images, daily auto-backups, and logs in:
  ```
  C:\ProgramData\Bakori Tech\Restaurant POS\
  ```

## Building Windows Installer (`Setup.exe`)
- **GitHub Actions** builds the installer on a version tag or a manual run. Pushing the matching release tag (for example, `v1.0.6`) also publishes `Bakori-Restaurant-POS-Setup-1.0.6.exe` to GitHub Releases.
- **Local Development:**
  ```powershell
  cd desktop
  npm install
  npm start        # Run desktop app locally
  npm run build    # Build Windows NSIS Setup.exe into desktop/dist/
  ```

## Upgrading to 1.0.6

- **Windows desktop** — Close the POS and run the installer. On first launch the app takes a checked SQLite snapshot of an existing database before upgrading it. The daily snapshot refreshes after changes while the app stays open and on clean shutdown. The latest 14 daily files are retained. Copy the uploads directory separately to preserve menu images and logos.
- **Existing web / XAMPP** — Back up MySQL, pause sales and run `php database/upgrade-1.0.6.php` from the project root with the appropriate database configuration. Deploy the matching PHP and frontend files together and reload all sales consoles. For a new installation, import `database/schema.sql`.
- **Interrupted payment** — Use **Retry same payment** in the same tab to recover the original receipt. The attempt survives a page reload. If the tab or app was closed, check Transactions before starting another sale. The database prevents a second sale for the same checkout key.
- **Held orders** — If another staff member saved or closed a ticket, reopen it from Open Orders and review the latest items. Payment and final edits now commit together.
- **Refunds** — Item refunds allocate the original discount and service charge across items and added VAT across taxable items. Earlier amount-only refunds reduce the remaining pool proportionally. The final item settles any rounding remainder. Use Full Refund to clear a legacy balance with no quantities left.
- **Payment reports** — Totals exclude change. For split tenders, change is deducted from cash first, then from the latest remaining tender. Receipts keep both the amount handed over and change due.

## Regression checks

Run `node tests/checkout.js` from the repository root with Node 22.16+ to exercise the desktop API and restore temporary SQLite snapshots. For the web implementation, `node tests/web.js` uses the local PHP CLI and local MySQL with permission to create and remove a disposable test database. Both suites use synthetic data.
