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
- **Automated via GitHub Actions:** Push a release tag (`git tag v1.0.0 && git push origin v1.0.0`) or trigger **Build & Release Windows Installer** from the Actions tab to build `Bakori-Restaurant-POS-Setup-1.0.0.exe` and publish it to GitHub Releases.
- **Local Development:**
  ```powershell
  cd desktop
  npm install
  npm start        # Run desktop app locally
  npm run build    # Build Windows NSIS Setup.exe into desktop/dist/
  ```
