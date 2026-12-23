; Custom NSIS Installer Script for Bakori Restaurant POS
; Creates shared C:\ProgramData\Bakori Tech\Restaurant POS directory structure
; (matching Copper POS pattern) and grants Users modify access so non-admin
; cashier accounts can write the SQLite database & uploads.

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

  ; Grant built-in Users group (S-1-5-32-545) Modify permissions recursively
  nsExec::ExecToLog 'icacls "$APPDATA\Bakori Tech\Restaurant POS" /grant *S-1-5-32-545:(OI)(CI)M /T /C /Q'
!macroend
