# Flujos de Finanzas: qué hace el sistema, paso a paso

Guía para entender el sistema de punta a punta. Todo lo que se dice aquí sale del código (`lib/finanzas*.js`, `api/finanzas.js`, `public/finanzas-ui.js`, `public/proveedor-ui.js`) y de `FLUJO_PC4.md`. Es una demostración académica con datos ficticios.

## 0. La idea central

Finanzas tiene **dos actores distintos** que no deben mezclarse:

| Actor | Qué es | Dónde se ve | Qué hace |
|---|---|---|---|
| **Agente de Finanzas** | Un programa con reglas, hace el trabajo de una persona del área | Agentes → Agente de Finanzas | Opera: factura, cobra, concilia, cotejo de proveedores, propone pagos, contabiliza |
| **Jefatura de Finanzas** | Una persona (humano superior) | Pestaña «Jefatura de Finanzas» | Decide lo que el agente no puede: excepciones, líneas grandes, firma del cierre, topes |

Reglas que lo gobiernan:

- **El agente decide solo dentro de sus topes.** Lo que los excede sube a la Jefatura con el caso ya armado (expediente, evidencia, motivo).
- **La IA no decide importes, saldos ni aprobaciones.** Todo cálculo es una regla en código. La IA solo interpreta lenguaje.
- **Nadie aprueba su propia excepción.** La Jefatura no decide lo que ella misma escaló, y el motivo de cada decisión es obligatorio.
- **Todo queda en la bitácora** (`bitacora_eventos`), que solo admite altas: agente, rol, actor, hora, pedido o documento, nivel y regla aplicada.
- **El servidor fija quién actúa** (`api/finanzas.js`): la pantalla no puede hacerse pasar por la Jefatura. La Jefatura solo firma `decidir_caso`, `decidir_linea`, `fijar_parametro`, `revertir` y `firmar_cierre`.

Niveles de autonomía que aparecen en la bitácora:

| Nivel | Significado |
|---|---|
| N1 | Consulta (solo informa) |
| N2 | Decide dentro de su facultad |
| N3 | Ejecuta por reglas |
| N4 | Escala a una persona con el caso armado |

## 1. Mapa general

```
CLIENTE ──pedido──► COMERCIAL ──PEDIDO_CONFIRMADO──► FINANZAS (agente)
   ▲                                                    │
   │ paga (abono)                                       ├─ FIN-01 ¿tiene crédito?
   │                                                    ├─ FIN-03 cronograma de cobros
   │                          ALMACÉN ─preparación─────►├─ FIN-04 factura (solo lo entregado con POD)
   │                       TRANSPORTE ─entrega + POD──►├─ FIN-06 cobros / FIN-08 discrepancias / FIN-09 NC
   │                                                    ├─ FIN-05 cartera, mora / FIN-07 banco / FIN-12 caja
   │                                                    │
PROVEEDOR ◄── OC ── PLANEAMIENTO / MANTENIMIENTO        ├─ FIN-10 cuentas por pagar (cotejo 3 vías)
   │  factura        ALMACÉN ─recepción────────────────►├─ FIN-11 pagos a proveedores / FIN-15 gastos
   └────────────────────────────────────────────────────►└─ FIN-13 asientos y cierre / FIN-14 indicadores
                                                         │
                                  fuera de facultad ─────► JEFATURA DE FINANZAS (persona)
```

Hay dos grandes lados: **ingresos** (lo que Gloria le vende al cliente y cobra) y **egresos** (lo que Gloria le compra a proveedores y paga). Los dos terminan en la contabilidad.

---

# PARTE A · Ingresos: el cliente

## FIN-01 · ¿El cliente tiene crédito? (N1)

**Cuándo ocurre:** al elegir la forma de pago del pedido y otra vez al confirmarlo.

1. El Agente Comercial pregunta a Finanzas si el pedido cabe en el crédito.
2. Finanzas aplica una sola regla: **línea de crédito − deuda vigente ≥ total del pedido**.
3. Responde una de tres cosas:
   - **SUFICIENTE:** el pedido sigue.
   - **INSUFICIENTE:** informa el saldo disponible y ofrece alternativas (pagar al contado, anticipo o pedir ampliación). Nadie «rechaza» el pedido.
   - **SUSPENDIDO:** el cliente tiene el crédito suspendido por mora (ver FIN-05).
4. Al confirmar el pedido a crédito, la deuda se compromete en la misma transacción.

## FIN-02 · Línea de crédito (N2 / N4)

**Cuándo ocurre:** el cliente (o el Agente Comercial por él) solicita una línea nueva o una ampliación.

1. **Valida la solicitud:** RUC de 11 dígitos, monto ≤ S/ 1 000 000, plazo ≤ 120 días. Una ampliación debe pedir una línea total mayor a la actual.
2. **Arma el expediente:** historial, días de cobro, deuda vigente, facturas vencidas, volumen de compra.
3. **Decide dentro de su facultad** y hace una oferta si se cumple todo esto: línea nueva hasta S/ 50 000 y 45 días, o ampliación hasta +30 %, con buen historial y sin facturas vencidas.
4. **Si excede** el tope, tiene facturas vencidas o no hay buen historial: **escala a la Jefatura de Finanzas**. La Jefatura aprueba, hace una contraoferta o rechaza, siempre con motivo. Nunca se reduce una línea ya aprobada.
5. **El cliente acepta la oferta** y solo entonces la línea se activa. La oferta vence a las 48 horas (`vigencia_oferta_horas`).
6. **Revisión periódica** (`revisar_lineas`, cada 90 días): el agente ofrece +30 % a quien tenga al menos 3 facturas pagadas sin pagos tardíos, sin facturas vencidas y use al menos el 80 % de su línea. Es solo una oferta: el cliente debe aceptarla.

## FIN-03 · Cronograma de cobros (N3)

**Cuándo ocurre:** al confirmarse el pedido (evento PEDIDO_CONFIRMADO).

El agente crea los cobros esperados según la forma de pago:

| Forma de pago | Cobros generados |
|---|---|
| Contado | Todo vence hoy |
| Anticipo | 40 % hoy y 60 % contra la última entrega |
| Crédito | Todo vence a los N días del plazo del cliente (30 por defecto) |

- Si la promesa de entrega se renegocia (v2), las fechas de cobro se desplazan lo mismo.
- **Compuerta financiera** (apagada por defecto): si se enciende, el pedido **no se puede despachar** hasta que el contado o el anticipo estén acreditados. Se acredita con `pago_previo`. A crédito nunca aplica.

## FIN-04 · Facturación (N3 / N4)

**Cuándo ocurre:** después de que el cliente aceptó una entrega. Es el botón **«Facturar lo entregado»** del Agente de Finanzas (también corre solo como control).

1. Solo se factura **lo entregado con POD** (prueba de entrega: nombre de quien recibe y hora real).
2. Nunca más de `entregado − ya facturado`.
3. Cada línea lleva precio de lista, descuento aprobado e IGV 18 %.
4. Se numera `FAC-001`, `FAC-002`… y se crea la **cuenta por cobrar** con su vencimiento.
5. Se emite el evento FACTURA_EMITIDA (aviso a Comercial).
6. **Bloqueos:** sin POD o con un exceso, el agente no factura y deja una alerta.
7. **Alerta de demora:** una entrega aceptada sin factura por más de 24 horas genera alerta.
8. **Condición de facturación:** por defecto se factura cada entrega aceptada. La Jefatura Comercial puede autorizar una sola vez «solo con entrega completa» al confirmar el pedido. Pedir otra condición escala.

**Dónde se ve la factura:** tabla «Facturas» del Agente de Finanzas, vista del cliente («Tus facturas por pagar») y Evidencia. Botón «Ver documento» o «Ver factura» abre la ventana con el detalle y el botón de imprimir.

## FIN-06 · Cobros (N3 / N4)

**Cuándo ocurre:** el cliente paga (en la vista de cliente, «Tus facturas por pagar»), o llega un abono del banco. Es el evento ABONO_RECIBIDO.

**Importante:** una factura a crédito **no queda cobrada sola**. Aparece «Esperando el pago del cliente» hasta que se registra un abono.

1. **Identificar:** el abono se aplica a la factura que nombra la referencia. Si no nombra ninguna, a la **más antigua**.
2. **Validar:** no puede superar el saldo, y su fecha no puede ser anterior a la factura.
3. **Aplicar:** baja el saldo de la CxC. Si el pedido era a crédito, libera la deuda vigente (el cliente recupera línea disponible).
4. **Abono sin pedido:** queda **POR_IDENTIFICAR** y no se aplica a nada. A los 10 días (`revisar_abonos`) se escala a la Jefatura.

## FIN-08 · Discrepancias (N3 / N4)

**Cuándo ocurre:** al conciliar el pedido (botón del Agente de Finanzas), compara pedido, guía de remisión, entrega y factura.

Cada motivo sigue su ruta y abre un **caso** con estados ABIERTA → EN_REVISION → RESUELTA, con responsable y evidencia:

| Motivo | Qué hace el agente |
|---|---|
| Producto fuera del pedido | Bloquea la factura y consulta a Comercial y Almacén |
| Guía mayor al pedido | No factura el excedente y consulta a Transporte y Almacén |
| Facturado más que entregado / factura no coincide con la guía | Emite una nota de crédito por la diferencia si cabe en el tope, y resuelve el caso |
| Faltante sin autorización | Deriva a Comercial para renegociar (decide el cliente y la Jefatura Comercial) |
| Monto no coincide | Recalcula precio, descuento e IGV; fuera de la tolerancia de S/ 0,01 por factura, escala |

Al re-conciliar no se duplican casos, y se cierran los que ya no aparecen.

## FIN-09 · Notas de crédito y cancelaciones (N3 / N4)

1. Valida la factura original: la NC no puede superar lo facturado menos las NC previas. El motivo es obligatorio.
2. **Hasta S/ 2 000** la emite el agente. Sobre ese monto, **escala** a la Jefatura.
3. La NC reduce la cuenta por cobrar. Lo que ya se cobró queda como saldo a favor.
4. Un pedido **sin facturar** se cancela liberando la reserva de stock, la deuda y los cobros esperados.
5. La Jefatura puede **revertir** una NC emitida por el agente (queda en bitácora con motivo).

## FIN-05 · Cartera y cobranza (proceso diario)

**Cuándo ocurre:** botón «Revisar cartera y mora» del Agente de Finanzas.

1. **Antigüedad de la deuda:** clasifica lo por cobrar en vigente, 1–30, 31–60, 61–90 y más de 90 días.
2. **Recordatorios:** uno 3 días antes del vencimiento y otro al vencer, una sola vez cada uno (evento RECORDATORIO_COBRO; en la demo queda como evento, no se envía a nadie real).
3. **Mora mayor a 30 días:** el crédito del cliente queda **SUSPENDIDO** (FIN-01 lo respeta) y se emite MORA_DETECTADA.
4. **Mora mayor a 60 días:** es crítica y **escala a la Jefatura**, un solo caso por cliente.
5. **Si el cliente regulariza:** el agente reactiva el crédito.
6. **Indicadores:** DSO y días de cobro frente al plazo.
7. **Promesa de pago** (`promesa_pago`): el cliente dice «pago el día 45». Se registra pero **no cambia el vencimiento ni la deuda**: solo mueve la proyección de caja.
8. **Prórroga** (`prorroga`): hasta 15 días, **una vez por factura**. La concede el agente y sí cambia el vencimiento. Una segunda prórroga, o más días, escalan.

## FIN-07 · Conciliación bancaria

**Cuándo ocurre:** se carga un extracto del banco (JSON) con «Conciliar extracto bancario».

1. Cruza cada partida del extracto con los cobros del sistema por **referencia, importe y fecha** (tolerancia de 3 días).
2. Clasifica y actúa:

| Clase | Qué significa | Acción |
|---|---|---|
| CONCILIADO | Banco y sistema coinciden | Nada |
| SOLO_BANCO | El banco tiene un abono que el sistema no | Crea un abono por identificar (FIN-06) |
| DUPLICADO_BANCO | El banco cobró dos veces | Reclamo, escala a la Jefatura |
| IMPORTE_DISTINTO | Mismo cobro, distinto monto | Hasta S/ 10 lo ajusta el agente; más, escala |
| SOLO_ERP | El sistema lo tiene, el banco no | El agente lo verifica |
| FECHA_FUERA | Coincide pero con más de 3 días de diferencia | El agente lo verifica |

3. Arma el **puente de diferencias** y comprueba que el control quede en 0.

## FIN-12 · Caja proyectada

**Cuándo ocurre:** botón «Proyectar caja».

1. **Entradas:** el saldo de cada factura por cobrar (en la fecha prometida si hay promesa, si no en su vencimiento; lo vencido entra hoy) y los cobros esperados de lo aún no facturado.
2. **Salidas:** las cuentas por pagar aprobadas con saldo, en su vencimiento.
3. **Saldo inicial:** el del último extracto bancario, o el que se indique.
4. Proyecta día a día durante 30 días.
5. Si la caja baja del mínimo configurado, emite **ALERTA_CAJA** (una sola vez por fecha).
6. Explica qué evento movió qué importe respecto a la proyección anterior.

---

# PARTE B · Egresos: el proveedor

Orden de las personas: **Finanzas da de alta al proveedor → el proveedor carga su catálogo → Planeamiento o Mantenimiento emiten la orden de compra → Almacén registra la recepción → el proveedor envía su factura → Finanzas coteja y paga.**

## B.0 · Preparación (quién hace qué antes de comprar)

| Paso | Quién | Dónde |
|---|---|---|
| 1. Dar de alta al proveedor (RUC, razón social, cuenta bancaria) y cambiar su cuenta | Agente de Finanzas | Agentes → Agente de Finanzas → «Maestro de proveedores» |
| 2. Cargar el catálogo (producto + precio sin IGV) | El **proveedor** | Vista Proveedor → «Mi catálogo» |
| 3. Emitir la orden de compra desde el catálogo | Planeamiento (insumos) o Mantenimiento (repuestos) | Plan de producción / Agente de Mantenimiento |
| 4. Registrar la recepción de lo comprado | Almacén | Agente de Almacén → «Recepción de compras» |
| 5. Enviar la factura contra una orden | El **proveedor** | Vista Proveedor → «Mis facturas» |

- El proveedor **no se da de alta a sí mismo ni cambia su cuenta bancaria**. Un proveedor sin cuenta verificada obliga a que la Jefatura autorice el primer pago.
- Sin catálogo del proveedor no se puede emitir una orden: la pantalla lo avisa.
- El precio de la orden y de la factura sale del catálogo, no se digita.

## FIN-10 · Cuentas por pagar: cotejo a tres vías (N3 / N4)

**Cuándo ocurre:** el proveedor envía su factura (evento FACTURA_PROVEEDOR).

Se compara **orden de compra ↔ recepción de Almacén ↔ factura**, en precio y cantidad, con tolerancia (por defecto cero, como en el ejemplo de clase S13). También se controlan duplicados.

1. **Si todo coincide:** la factura se **aprueba** y nace la **cuenta por pagar** (con IGV 18 %).
2. **Si no coincide:** la factura queda en **INCIDENCIA**, bloqueada fuera de cualquier propuesta de pago, y el agente pide la corrección al proveedor.
   - Ejemplo S13: 100 cajas facturadas − 90 recibidas = 10 de diferencia = S/ 280 sin IGV. Con 90 válidas quedan S/ 2 520 (S/ 2 973,60 con IGV).
3. **El proveedor corrige:** envía una factura nueva indicando cuál reemplaza (`reemplaza`). La original queda REEMPLAZADA y la corregida se cotea.
4. **Excepción:** si se quiere aprobar la diferencia tal cual, el agente usa **«Pedir excepción a la Jefatura»**. Solo la Jefatura puede aprobarla.
5. Lo recibido no puede superar lo ordenado (regla de oro 3).

**Dónde se ve:** el proveedor ve sus facturas con estado y observación en «Mis facturas». El agente las ve en «Facturas de proveedores» e «incidencias». Ambos tienen «Ver documento».

## FIN-11 · Pagos a proveedores (N2 / N4)

1. **Proponer lote** (`proponer_lote`): reúne las cuentas por pagar aprobadas que vencen dentro de 7 días o ya vencieron.
2. **Autorización por el agente**, solo si se cumple todo: lote ≤ S/ 20 000, solo facturas aprobadas, **caja suficiente** y proveedor verificado (cuenta verificada). Emite PAGO_AUTORIZADO.
3. **Escala a la Jefatura** si: el lote supera el tope, el proveedor es nuevo, hay cambio de cuenta bancaria, o la caja es insuficiente o desconocida. Al aprobar el lote, la Jefatura deja verificado al proveedor y su cuenta.
4. **Aplicar pago del banco** (`aplicar_pago`): cuando el banco ejecuta, baja la cuenta por pagar. El cargo se concilia con FIN-07 (una línea del extracto por pago).
5. No se paga más que el saldo, ni con fecha anterior a la factura (regla de oro 2).

## FIN-15 · Gastos (N2 / N4)

1. Mantenimiento solicita un gasto (evento SOLICITUD_GASTO).
2. Hasta S/ 1 000 el agente lo aprueba solo y emite la orden de compra.
3. Sobre el tope, escala. La Jefatura aprueba (nace la orden de compra) o rechaza.

---

# PARTE C · Contabilidad y control

## FIN-13 · Asientos y cierre del periodo

1. **Contabilizar** (`contabilizar`): genera un asiento por documento: VENTA (con costo de ventas), COBRO, NOTA_CREDITO (y su reversa si se anula), COMPRA y PAGO_PROVEEDOR. Cada asiento cuadra al céntimo y es idempotente (no se duplica al repetir).
2. **Preparar cierre** (`preparar_cierre`):
   - concilia los auxiliares de cuentas por cobrar y por pagar con las cuentas 12 y 42 del mayor;
   - revisa documentos sin contabilizar y casos abiertos;
   - calcula el estado de resultados y el flujo de efectivo del periodo.
3. **Lo firma una persona** (`firmar_cierre`, Jefatura de Finanzas, sección «Cierres contables por firmar»). El agente prepara; no firma.
4. **Un periodo cerrado no admite asientos nuevos**: quedan bloqueados con alerta.

Cuentas: la 10, 12, 21, 69 y 70 son las de la clase S14 (la 12 son las cuentas por cobrar). Las cuentas 40 (IGV), 42 (cuentas por pagar) y 60 (compras) son una adición del documento y deben verificarse con el curso.

## FIN-14 · Indicadores y análisis

Botón «Indicadores»: días de cobro frente al plazo, antigüedad, días de la constancia de entrega a la factura, alertas sin factura, tiempo de resolución de casos, margen realizado por factura frente al mínimo del producto, y total por pagar y vencido. `analisis_variacion` reproduce los puentes de la clase S14 (utilidad bruta: volumen frente a margen, caso Ferreycorp; flujo operativo, caso Alicorp). Todas las cifras salen de reglas, no de IA.

---

# PARTE D · La Jefatura de Finanzas (la persona)

Pantalla «Jefatura de Finanzas». **No ejecuta operaciones del agente.** Solo:

1. **Decide casos escalados:** Aprobar o Rechazar con motivo obligatorio. Casos típicos: línea de crédito fuera de tope, NC mayor a S/ 2 000, mora crítica, duplicado bancario, ajuste mayor a S/ 10, excepción en una factura de proveedor, lote de pago escalado, gasto mayor a S/ 1 000.
2. **Firma el cierre contable.**
3. **Fija los topes** (tabla de parámetros). Cada cambio queda como PARAMETRO_AJUSTADO.
4. **Supervisa** las decisiones y excepciones del agente (solo lectura) y puede **revertir** una nota de crédito o retirar una oferta de línea aún no aceptada.
5. Ve los casos ya resueltos.

Topes principales (por defecto, todos ajustables):

| Tope | Valor |
|---|---|
| Línea nueva | S/ 50 000 y 45 días |
| Ampliación | +30 % |
| Prórroga | 15 días, una vez |
| Nota de crédito | S/ 2 000 por documento |
| Ajuste bancario | S/ 10 por partida |
| Abono sin identificar | 10 días |
| Lote de pago | S/ 20 000 |
| Gasto | S/ 1 000 |
| Mora que suspende el crédito | 30 días (crítica: 60) |

---

# PARTE E · Recorrido completo de un caso (ejemplo)

**Ingreso (cliente La Alameda, pedido a crédito):**
1. El cliente pide 360 cajas y elige crédito → FIN-01 consulta: suficiente.
2. Se confirma el pedido → FIN-03 crea el cobro esperado a 30 días; la deuda se compromete.
3. Almacén prepara y Transporte entrega con POD; el cliente acepta la entrega.
4. «Facturar lo entregado» → FIN-04 emite `FAC-001` y crea la cuenta por cobrar. Comercial recibe el aviso.
5. La factura queda **Pendiente / Esperando el pago del cliente**.
6. El cliente paga (o llega el abono del banco) → FIN-06 aplica el abono a `FAC-001`, la deuda se libera.
7. Si hay diferencia entre guía y factura → FIN-08 abre un caso; si es de poco monto, una NC (FIN-09).
8. Si el cliente se atrasa → FIN-05: recordatorios, suspensión a los 30 días, caso para la Jefatura a los 60.
9. Todo se contabiliza (FIN-13) y entra a la proyección de caja (FIN-12).

**Egreso (insumo de un proveedor nuevo):**
1. Finanzas da de alta al proveedor; el proveedor carga su catálogo.
2. Planeamiento emite la orden de compra `OC-001` por 100 cajas.
3. Almacén recibe 90 cajas.
4. El proveedor envía `FP-001` por 100 cajas → cotejo: 100 − 90 = 10 → **INCIDENCIA**.
5. El proveedor envía la factura corregida `FP-001-R` por 90 → se aprueba y nace la cuenta por pagar de S/ 2 973,60.
6. «Proponer lote de pago» → proveedor nuevo ⇒ **escala a la Jefatura**, que lo aprueba y verifica la cuenta.
7. «Aplicar pago del banco» → baja la cuenta por pagar.
8. «Contabilizar» → «Preparar cierre» → la Jefatura **firma el cierre**.

---

# PARTE F · Cómo se conecta todo (eventos)

| Evento | De → a | Para qué |
|---|---|---|
| CONSULTA_CREDITO, SOLICITUD_CREDITO, PEDIDO_CONFIRMADO | Comercial → Finanzas | Crédito, línea, cronograma |
| DESCUENTO_APROBADO, PROMESA_V2 | Jefatura Comercial → Finanzas | Precio de la factura, fechas de cobro |
| PREPARACION_CON_FALTANTE | Almacén → Finanzas | Facturación y caja |
| ENTREGA_ACEPTADA | Transporte → Finanzas | Habilita la factura |
| DEVOLUCION_O_MERMA | Almacén / Calidad → Finanzas | Nota de crédito |
| ABONO_RECIBIDO, EXTRACTO_BANCARIO | Banco → Finanzas | Cobros y conciliación |
| PROMESA_PAGO | Comercial → Finanzas | Caja proyectada |
| ORDEN_COMPRA, RECEPCION_ACEPTADA, FACTURA_PROVEEDOR | Planeamiento, Mantenimiento, Almacén, Proveedor → Finanzas | Cotejo a tres vías |
| SOLICITUD_GASTO | Mantenimiento → Finanzas | Gastos |
| FACTURA_EMITIDA | Finanzas → Comercial | Aviso de factura |
| MORA_DETECTADA | Finanzas → Comercial y Jefatura Comercial | Cobranza |
| RECORDATORIO_COBRO | Finanzas → Cliente (vía Comercial) | Aviso de vencimiento |
| ALERTA_CAJA | Finanzas → Jefaturas | Caja baja |
| PAGO_AUTORIZADO | Finanzas → Banco | Orden de pago |
| ESCALAMIENTO_FINANZAS | Finanzas → Jefatura de Finanzas | Caso fuera de facultad |
| DECISION_*, ALERTA_FINANZAS, PARAMETRO_AJUSTADO, ASIENTO_REGISTRADO, CIERRE_PERIODO | Internos | Quedan en la bitácora |

## Qué no hace todavía

- La promesa de pago y la solicitud de crédito **por chat** no están conectadas: hoy entran por acciones del panel.
- Los recordatorios **no se envían** al cliente: quedan como evento.
- Impuestos distintos del IGV (detracciones, retenciones), planillas, deuda financiera y presupuesto.
- OTIF y fill rate cruzados con la facturación.
