# Gestión jurídica PC

Programa para llevar casos jurídicos laborales: peticiones, tutelas, demandas, Ministerio del Trabajo,
requerimientos, tareas, descuentos y cuentas de cobro. Funciona sin internet y guarda los datos solo en tu computador.

## Descargar

Ve a **[Descargas (última versión)](https://github.com/Sebasmube/gestion-juridica-pc/releases/latest)** y elige:

| Sistema | Archivo |
|---|---|
| Windows 10/11 | `Instalar-Gestion-juridica-PC.exe` |
| macOS (Intel y Apple Silicon) | `Gestion-juridica-PC-mac.dmg` |
| Linux | `Gestion-juridica-PC-x86_64.AppImage` |

Enlaces directos:
- Windows: https://github.com/Sebasmube/gestion-juridica-pc/releases/latest/download/Instalar-Gestion-juridica-PC.exe
- macOS: https://github.com/Sebasmube/gestion-juridica-pc/releases/latest/download/Gestion-juridica-PC-mac.dmg
- Linux: https://github.com/Sebasmube/gestion-juridica-pc/releases/latest/download/Gestion-juridica-PC-x86_64.AppImage

### Primera vez
- **Windows:** si aparece "Windows protegió su PC", pulsa *Más información* y *Ejecutar de todas formas*.
- **macOS:** abre el .dmg y arrastra la app a Aplicaciones. La primera vez, haz clic derecho sobre la app y elige *Abrir*
  (o en Ajustes del Sistema › Privacidad y seguridad, pulsa *Abrir igualmente*).
- **Linux:** da permiso de ejecución al archivo (`chmod +x Gestion-juridica-PC-x86_64.AppImage`) y ábrelo.

Al abrirla por primera vez, crea tu empresa (nombre, color y carpeta) y completa tus datos para las cuentas de cobro.

## Actualizaciones
El programa busca versiones nuevas al abrirse y cada 6 horas. Cuando hay una, la descarga, comprueba su huella
SHA-256 y se instala al pulsar *Actualizar ahora* o al cerrar la app. Antes guarda una copia de tus datos.

## Publicar una versión nueva
Sube el número de versión en `package.json` (y en `installer.nsi`) y súbelo a la rama main.
GitHub Actions construye los tres instaladores y publica la versión nueva.
