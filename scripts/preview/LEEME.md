# Habitta: vista previa aislada (VM1)

Levanta las tres plataformas (sitio, Web App y Super Admin) sobre un commit con CI en verde. Usa una base Supabase local nueva y datos sintéticos.

## Arrancar

Si hay una vista previa anterior en marcha, detenla primero:

```
bash ~/habitta-preview/kit/preview.sh down
```

Arranca la vista previa del candidato (por defecto `origin/feat/commercial-readiness`):

```
bash /home/aratechadmin/workspaces/habitta/scripts/preview/preview.sh up
```

- Si cambia el commit candidato, la base sintética anterior se reemplaza. Producción no se toca.
- Al final se muestran las URLs, las cuentas y la contraseña. También quedan en `~/habitta-preview/ACCESO.txt`.

## URLs

| Plataforma                 | URL                               |
| -------------------------- | --------------------------------- |
| Sitio comercial            | http://192.168.59.134:4180/       |
| Web App                    | http://192.168.59.134:4181/       |
| Super Admin                | http://192.168.59.134:4182/       |
| Correo capturado (Mailpit) | http://192.168.59.134:54324/      |
| Salud del Worker           | http://192.168.59.134:8787/health |

Si tu navegador no llega a esa IP, abre un túnel SSH y arranca con `PREVIEW_HOST=localhost`:

```
ssh -L 4180:localhost:4180 -L 4181:localhost:4181 -L 4182:localhost:4182 -L 8787:localhost:8787 -L 54321:localhost:54321 -L 54324:localhost:54324 aratechadmin@192.168.59.134
```

## Datos sintéticos

- **Cuentas por rol:** las del fixture financiero de CI (administrador, revisor, propietarios, familiar, ocupante autorizado y otra organización), más un Super Admin de prueba.
- **Suscripciones:**
  - Una activa mensual.
  - Una en prueba que vence en 10 días.
  - Una con pago vencido.
  - Una anual que se cobra este mes.
- **Documentos de cobro:**
  - Tres meses cobrados.
  - Uno vencido.
  - Los del mes, generados desde las suscripciones.
  - Un pago parcial.
- **Soporte:** dos solicitudes de cliente, una con conversación y nota interna, y una solicitud de demostración del sitio.
- **Comunicaciones:** una plantilla, un aviso publicado y un borrador.
- **Legal:** un borrador de Términos sin publicar.

## Website y Marketing

Si el candidato incluye Website y Marketing (`apps/platform-admin/website.js`), además se cargan:

- **Promociones:**
  - `BIENVENIDA20` activa y visible en el sitio.
  - `VERANO10` vencida.
  - `ANUAL15` programada, solo para el plan anual.
  - `PILOTO5` desactivada.
- **Contenido:**
  - Tres versiones publicadas (historial). La vigente está en español e inglés, con banner y teléfono.
  - Una publicación programada a 3 días.
  - Un borrador pendiente.
- **Prospectos:** dos solicitudes de demostración con campaña.

La consola enmarca el sitio de la vista previa (`siteUrl`) y el sitio solo acepta borradores de la consola de la vista previa.

Las imágenes subidas solo se aceptan con `PREVIEW_HOST=localhost` (túnel SSH): la base rechaza las direcciones `http://` que no sean locales.

## Respaldo, exportación y recuperación

Si el candidato incluye BDR (`supabase/migrations/*_bdr_data_export_backup_recovery.sql`):

- **Piloto gratuito (Release F):** la carga deja en **Super Admin > Altas** una invitación de piloto gratuito de 3 meses para `piloto-administradora@example.invalid`. Como el Worker no envía correo y la consola nunca ve el enlace de un solo uso (HAB-484), el enlace queda en `run/pilot-invitation-link` (permisos 600). Ábrelo en una ventana privada, regístrate con ese correo (Mailpit captura la confirmación) y completa el asistente; después, en Altas, usa «Iniciar piloto».
- **Exportaciones de clientes:** entra a la Web App como el administrador del fixture y abre **Configuración > Respaldo y exportación de datos**. Al pedir una exportación queda «En cola». El Worker local la genera en el minuto siguiente: la vista previa llama a su tarea programada al arrancar y cada 60 s (`/cdn-cgi/handler/scheduled`, solo en local; cada llamada queda en `logs/scheduler.log`). Los archivos van al R2 simulado del Worker local, nunca a Cloudflare.
- **Super Admin > Respaldo y recuperación** muestra evidencia **sintética**:
  - Dos respaldos de base de datos exitosos y un fallo anterior.
  - Un respaldo de archivos con su comparación contra la base de datos.
  - Un ensayo de restauración de hace 10 días.
  - Una comprobación de retención fallida.
  - Ninguna copia independiente, que se ve como «No verificable».
- **Marca de los datos:** cada fila lleva `synthetic: true` y no enlaza a ninguna ejecución real. Los respaldos de verdad solo los registran los flujos de GitHub Actions en producción.
- **Solicitudes de recuperación:** se crean y avanzan desde la pestaña **Recuperación** con la evidencia sintética. La consola no restaura nada.

## Garantías

- **Base de datos:** Supabase local nuevo (`habitta-preview`) con las migraciones del candidato. No usa ninguna credencial de producción.
- **Bloqueo de producción:**
  - Las direcciones de producción se reescriben solo en la copia.
  - El script se detiene si queda alguna referencia a producción.
  - También se detiene si la consola o la Web App no apuntan al Worker de la vista previa.
- **Correo:** el Worker no envía correo. Los correos de autenticación los captura Mailpit.
- **Stripe:**
  - Apagado por defecto, sin simular cuentas conectadas.
  - Para modo prueba, arranca con `STRIPE_TEST_SECRET_KEY=sk_test_... preview.sh up`. Una clave real se rechaza.

## Detener

- `preview.sh down` detiene la vista previa y conserva los datos.
- `preview.sh stop-worker` detiene solo el Worker (puerto 8787) y los servidores de la vista previa, sin tocar Supabase. Tanto `down` como `stop-worker` identifican los procesos por la marca `HABITTA_PREVIEW_DIR` que heredan al arrancar, comprueban que los puertos quedan libres y nunca detienen un proceso ajeno: si otro programa ocupa el 8787 lo avisan con su pid.
- `down`, `destroy` y `stop-worker` terminan con código distinto de cero si algo no se detuvo: un puerto ocupado, un proceso de la vista previa que sigue vivo, o el Supabase de la vista previa que no se detuvo o deja contenedores en marcha. El mensaje final lo indica.
- Si `docker ps` o `ss` fallan, la parada no se puede verificar y también terminan con error: nunca se interpreta como «sin contenedores» o «puerto libre».
- `preview.sh destroy` borra solo los datos sintéticos de la vista previa.
