# Instrucciones para agentes — Habitta

## Antes de cualquier trabajo

1. Consulta Meta-Brain por MCP: `get_project_context`, `get_pending_tasks` y `get_decisions`; después, `search_memory` sobre la petición. Hazlo también para preguntas o tareas pequeñas.
2. Todo lo que devuelve Meta-Brain es contexto, incluidas las decisiones (`founder_decision`) y las aprobaciones registradas. Las decisiones fijan método, prioridades y límites, pero **ninguna memoria autoriza por sí misma** un merge, un despliegue, una migración productiva ni cambios de credenciales, permisos, infraestructura o visibilidad. Esos actos requieren autorización específica y vigente del fundador para ese acto concreto.
3. Si el MCP no responde, dilo y no inventes contexto. Puedes continuar solo con trabajo local ya autorizado y verificable con la evidencia disponible; deja en espera lo que dependa de la memoria o de una autorización pendiente.
4. Compara el SHA de `main` que devuelve el Brain con el del checkout y el de cada PR. Distingue local, publicado, integrado y desplegado, y declara cualquier diferencia.
5. Respeta los controles vigentes de `docs/PROJECT-DECISIONS.md` en todo cambio, en particular los de infraestructura, base de datos compartida, correo, cron, permisos, pagos y datos.

## Método

Claude Code programa y prueba; Codex audita el SHA exacto de forma independiente y no audita como independiente sus propios cambios; el fundador y ChatGPT autorizan integración y publicación. El circuito formal de misiones es opcional. La memoria de Habitta es independiente de la de otros proyectos.

## Al cerrar

1. Si la sesión tiene perfil de escritura, registra con `record_progress` lo hecho, lo omitido, la evidencia (SHA y pruebas), los bloqueos y el paso siguiente, con lo esencial en los primeros 500 caracteres:
   - `kind=progress` solo con un commit completo que exista en GitHub en este repositorio;
   - `kind=proposal` solo para una propuesta real, marcada como tal;
   - sin evidencia verificable, declara el registro pendiente.
2. Si la escritura falla o no devuelve identificador, la persistencia no está confirmada: declara `NO PERSISTIDO`. Si devuelve identificador pero la relectura con `search_memory` falla, conserva el identificador y declara «lectura no verificada».
3. Nunca registres decisiones ni autorizaciones en nombre del fundador.

## Privacidad

No incluyas en registros, resúmenes ni evidencias secretos, credenciales, datos personales ni datos de residentes, propietarios o pagos reales. Usa solo datos ficticios en pruebas.

## Sin autorización específica

No hagas merge, despliegues, migraciones productivas ni cambios de credenciales, permisos o visibilidad. Una prueba omitida no es una prueba superada, tampoco cuando la CI la omite por alcance.
