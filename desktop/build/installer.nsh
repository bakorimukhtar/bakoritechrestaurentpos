; Custom NSIS Installer Script for Bakori Restaurant POS
; Creates shared ProgramData directory structure (matching Copper POS pattern)
; and grants Users modify access so non-admin cashier accounts can write DB & uploads.

!macro customInstall
  CreateDirectory "$COMMONAPPDATA\Bakori Tech"
  CreateDirectory "$COMMONAPPDATA\Bakori Tech\Restaurant POS"
  CreateDirectory "$COMMONAPPDATA\Bakori Tech\Restaurant POS\database"
  CreateDirectory "$COMMONAPPDATA\Bakori Tech\Restaurant POS\uploads"
  CreateDirectory "$COMMONAPPDATA\Bakori Tech\Restaurant POS\uploads\logos"
  CreateDirectory "$COMMONAPPDATA\Bakori Tech\Restaurant POS\uploads\menu"
  CreateDirectory "$COMMONAPPDATA\Bakori Tech\Restaurant POS\backups"
  CreateDirectory "$COMMONAPPDATA\Bakori Tech\Restaurant POS\logs"

  ; Grant built-in Users group (S-1-5-32-545) Modify permissions recursively
  nsExec::ExecToLog 'icacls "$COMMONAPPDATA\Bakori Tech\Restaurant POS" /grant *S-1-5-32-545:(OI)(CI)M /T /C /Q'
!macroend
