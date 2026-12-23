; Custom NSIS Installer Script for Bakori Restaurant POS
; 1. Creates shared C:\ProgramData\Bakori Tech\Restaurant POS directory structure
; 2. Automatically backs up any existing restaurant.db before upgrading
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

  ; Safety backup of existing database before completing upgrade (never overwrites live DB)
  IfFileExists "$APPDATA\Bakori Tech\Restaurant POS\database\restaurant.db" 0 +2
    CopyFiles /SILENT "$APPDATA\Bakori Tech\Restaurant POS\database\restaurant.db" "$APPDATA\Bakori Tech\Restaurant POS\backups\restaurant_pre_upgrade.db"

  ; Grant built-in Users group (S-1-5-32-545) Modify permissions recursively
  nsExec::ExecToLog 'icacls "$APPDATA\Bakori Tech\Restaurant POS" /grant *S-1-5-32-545:(OI)(CI)M /T /C /Q'
!macroend

!macro customUnInstall
  ; Intentionally leave $APPDATA\Bakori Tech\Restaurant POS untouched so upgrades
  ; and reinstalls never lose restaurant data, sales history, logos, or menu photos.
!macroend
