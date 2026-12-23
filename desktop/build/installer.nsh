; Custom NSIS Installer Script for Bakori Restaurant POS
; 1. Creates shared C:\ProgramData\Bakori Tech\Restaurant POS directory structure
; 2. Request a checked SQLite snapshot on first launch before schema upgrades
; 3. Never deletes business data, SQLite database, or uploaded images on update/uninstall

!macro customInstall
  SetShellVarContext all
  CreateDirectory "$APPDATA\Bakori Tech"
  CreateDirectory "$APPDATA\Bakori Tech\Restaurant POS"
  CreateDirectory "$APPDATA\Bakori Tech\Restaurant POS\database"
  CreateDirectory "$APPDATA\Bakori Tech\Restaurant POS\uploads"
  CreateDirectory "$APPDATA\Bakori Tech\Restaurant POS\uploads\logos"
  CreateDirectory "$APPDATA\Bakori Tech\Restaurant POS\uploads\menu"
  CreateDirectory "$APPDATA\Bakori Tech\Restaurant POS\backups"
  CreateDirectory "$APPDATA\Bakori Tech\Restaurant POS\logs"

  ; Let SQLite read committed WAL pages instead of copying the main file alone.
  Push $0
  IfFileExists "$APPDATA\Bakori Tech\Restaurant POS\database\restaurant.db" 0 +3
    FileOpen $0 "$APPDATA\Bakori Tech\Restaurant POS\backups\upgrade.pending" w
    FileClose $0
  Pop $0

  ; Grant built-in Users group (S-1-5-32-545) Modify permissions recursively
  nsExec::ExecToLog 'icacls "$APPDATA\Bakori Tech\Restaurant POS" /grant *S-1-5-32-545:(OI)(CI)M /T /C /Q'
!macroend

!macro customUnInstall
  ; Intentionally leave $APPDATA\Bakori Tech\Restaurant POS untouched so upgrades
  ; and reinstalls never lose restaurant data, sales history, logos, or menu photos.
!macroend
