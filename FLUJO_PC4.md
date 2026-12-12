# Recorrido del pedido hasta el cobro — PC4

Extiende el agente de la PC3 (que llegaba hasta el pedido confirmado) con el camino físico y financiero del pedido:
**almacén → despacho (guía de remisión) → entrega → factura → cuenta por cobrar → cobro → conciliación**, con OTIF medido
contra la promesa original y contra la renegociada. Mantiene el principio de la PC3: **la IA interpreta, las reglas deciden,
las personas aprueban lo que excede al agente y todo queda en bitácora.** Datos sintéticos; no hay SAP, pagos ni transporte reales.

## 1. Cómo se usa

| Qué | Dónde |
|---|---|
| Caso de la exposición | `/?escenario=pc4` → botón **▶ Iniciar caso PC4 · 360 cajas** |
| Cualquier otro pedido | Confirmar un pedido en el chat y abrir **Agentes** (el recorrido funciona con cualquier cliente, producto, cantidad, precio o descuento) |
| Vistas separadas | El interruptor **👤 Cliente / 🏢 Personal de Gloria** (arriba a la derecha) cambia lo que se ve. **Cliente**: solo el chat con su agente comercial y un estado simple de su pedido. **Personal**: los agentes (Comercial · seguimiento, Almacén, Transporte, Mantenimiento, Finanzas), Jefatura Comercial (aprueba el cambio de entrega), Finanzas (créditos), Evidencia, Stock y Plan de producción. Es un simulador: no hay inicio de sesión real. Los controles de la demostración (modo, «Iniciar caso PC4», «Nueva simulación») están en una barra aparte |
| Endpoint | `/api/recorrido` (GET: seguimiento; POST: acciones) |

## 2. Agentes: qué decide cada uno y a quién escala

| Agente | Decide solo | Escala a (persona) |
|---|---|---|
| Comercial | Descuento hasta 5 %; propone la entrega parcial cuando hay faltante | Jefatura Comercial: descuentos de 5 % a 12 % y **todo cambio de entrega** |
| Almacén (WMS) | Revisar lotes liberados, preparar y embalar; confirmar cuántas cajas quedaron realmente listas y reportar la diferencia. **Termina en «listo para despacho»** | Jefatura Comercial, ante faltantes o cambios de entrega |
| Calidad (QM) | — (solo una persona libera) | Libera la producción asignada al pedido |
| Transporte (TMS) | Aceptar la carga lista, verificar peso y volumen contra el vehículo, fijar ruta y ventana horaria, **despachar con guía de remisión** y cerrar con la **constancia de entrega (POD)**: quién recibe y a qué hora (simulado) | — |
| Mantenimiento | Informar el impacto de la parada de la cerradora; no reprograma | Jefatura de Planta (fuera del alcance de la demo) |
| Finanzas | Facturar lo entregado si todo concilia; registrar cobros | Finanzas, ante discrepancias pedido–guía–factura |

## 3. Reglas que el sistema hace cumplir (en `lib/postpedido.js` y `lib/recorrido.js`, nunca la IA)

1. **No se despacha sin pedido aprobado** ni más de lo que el almacén dejó listo y aún no salió. El despacho lo hace Transporte, con guía.
2. **No se prepara más de lo que existe**: solo cuenta el stock reservado cuyo lote **sigue liberado por Calidad y vigente**, y la producción **ya liberada por Calidad**. Aunque el almacén dicte una cantidad mayor, se rechaza.
3. **Calidad no libera la producción antes de su fecha de disponibilidad**, y esa producción **no se despacha antes** de esa fecha.
4. **No se factura más de lo entregado**; cada factura nace de las entregas reales.
5. **Pedido, guía y factura deben coincidir**. Una diferencia sin autorización es *discrepancia* y exige a una persona de Finanzas.
6. **Un cambio de entrega solo se aplica con aceptación del cliente Y aprobación de Jefatura Comercial.** La promesa original queda **congelada**; el cambio crea una versión nueva y el OTIF se mide contra ambas.
7. **Todo queda en bitácora** (quién, rol, acción y fecha de la simulación). En la base, la bitácora y la promesa original son inmutables (*triggers*).
8. **Transporte**: la carga no puede exceder la capacidad del vehículo (peso ni volumen); la entrega exige constancia (quién recibe y hora real). Las fechas de despacho, recepción, factura y cobro **no pueden estar en el pasado de la simulación ni retroceder** respecto del paso anterior.
9. **Efectos en el negocio**: el despacho descuenta el stock físico (y libera la reserva; si el inventario no alcanza, la operación se revierte), y el cobro de un pedido a crédito libera la deuda vigente del cliente.

## 4. Caso de la demostración (valores con los precios del agente: UHT S/ 60, evaporada S/ 58, fresca S/ 62)

Pedido confirmado de La Alameda: 180 UHT + 60 evaporada 400 g + 120 fresca = 360 cajas, **S/ 25,629.60** con IGV, a crédito de 30 días, **prometido completo el primer día de entrega**. En almacén hay 340 cajas liberadas; las otras 20 de evaporada dependen de la orden **OP-EVA-1711** (disponible el día siguiente, por la parada de la cerradora).

| Paso | Quién | Resultado esperado |
|---|---|---|
| 1. Preparar y embalar | Almacén | 340 de 360 «listas para despacho»; el agente detecta el faltante y **propone** entregar 340 el día 1 y 20 el día 2 (escala a Jefatura) |
| 2. Aceptar | Cliente (chat) | Aún rige la promesa original |
| 3. Aprobar | Jefatura Comercial | Nace la promesa renegociada v2; la original queda congelada |
| 4. Despachar y entregar | Transporte | Acepta la carga (340 cajas = 4,080 kg y 13.6 m³ → camión mediano), emite la guía GR-001 y baja el stock físico; el cliente firma la constancia de entrega |
| 5. Facturar | Finanzas | FAC-001 = **S/ 24,260.80** |
| 6. Conciliar | Finanzas | *Parcial autorizada* (20 cajas pendientes autorizadas) |
| 7. Liberar | Calidad | Libera las 20 cajas desde su fecha de disponibilidad |
| 8. Preparar, despachar y entregar | Almacén / Transporte | 360 de 360; guía GR-002 de 20 cajas, con su constancia |
| 9. Facturar y conciliar | Finanzas | FAC-002 = **S/ 1,368.80**; total S/ 25,629.60; conciliación **Cuadra** |
| 10. Cobrar | Finanzas | Pedido cobrado; la deuda vigente del cliente baja a 0 |
| Evidencia | — | Cumplimiento de la primera entrega **94.4 %**; OTIF original **INCUMPLIDO** (entrega tardía); OTIF renegociado **CUMPLIDO** |

Las fechas se calculan solas respecto al día real (solo días hábiles, sin feriados, en el mes siguiente): con fecha real de noviembre de 2026 el día 1 es el lunes 14/12/2026 y el día 2 el martes 15/12/2026; con fecha real de diciembre pasan a enero de 2027 (18 y 19).

**Supuestos sintéticos del transporte** (`lib/transporte.js`; no son datos reales de Gloria): 1 caja ≈ 12 kg y 0.04 m³; flota de tres camiones (3 t / 14 m³, 8 t / 32 m³ y 15 t / 55 m³); ruta fija de 18 km y 55 min; ventanas de 08:00–12:00 y 12:00–16:00. No hay GPS, seguimiento en tiempo real ni transportista real. **Caso normal**: 100 cajas de UHT, sin excepción, factura de S/ 7,080.

## 5. Despliegue y requisitos

1. Base Supabase con `sql/01` a `sql/05` ya ejecutados (ver `README.md`).
2. **Ejecutar `sql/06_recorrido_postpedido.sql`** en el SQL Editor. Debe responder «Recorrido postpedido instalado». Solo crea funciones y es seguro repetirlo: las tablas del recorrido se crean solas, dentro de cada simulación, la primera vez que se usa. No requiere variables de entorno nuevas.
3. Desplegar en Vercel (la rama o `main`). Abrir `/?escenario=pc4` y usar **Nueva simulación** antes de cada recorrido.

## 6. Verificación realizada

| Qué | Cómo | Resultado |
|---|---|---|
| Reglas, orquestación y vistas | `npm test` (sin claves ni base de datos) | 274 pruebas pasan, incluidos el caso normal, la excepción 340 + 20, un caso con otro cliente y precios, producción sin liberar, lote bloqueado y vencido, fechas pasadas, capacidad del vehículo y constancia de entrega |
| SQL `01`–`06`, precarga del caso y recorrido completo | 53 comprobaciones ejecutadas contra **PostgreSQL 16 real (PGlite)**: tablas, columnas de transporte y constancia, actualización de simulaciones antiguas, *triggers* de evidencia inmutable, descuento de stock, bloqueos de Calidad, rollback ante error | Todas pasan |
| Interfaz | Recorrido completo con clics en un servidor local con datos en memoria | Coincide con lo esperado de la sección 4 |
| **Supabase real (pooler 6543)** | **Pendiente**: ejecutar `sql/06` y recorrer el caso en la versión desplegada | — |

## 7. Diagnóstico y recuperación

| Síntoma | Causa probable | Qué hacer |
|---|---|---|
| Las pantallas de Agentes muestran «No se pudo cargar el recorrido» | No se ejecutó `sql/06` o la base no responde | Ejecutar `sql/06`; revisar `/api/health?groq=1` y Vercel → Logs → `/api/recorrido` |
| «El caso PC4 solo se inicia desde…» | Se abrió otro modo | Entrar con `/?escenario=pc4` |
| Una acción se rechaza con un mensaje de regla | La regla funcionó (por ejemplo, producción sin liberar o fecha anticipada) | Leer el mensaje: indica el paso que falta (liberar en Calidad, esperar la fecha, aprobar el cambio) |
| El recorrido quedó en un estado raro durante la práctica | Pasos hechos en otro orden | Pulsar **Nueva simulación**; cada una trabaja sobre una copia aislada de los datos |

Una grabación puede respaldar la exposición, pero no reemplaza la ejecución en vivo.

## 8. Declaración de uso de IA y validación humana

El agente usa DeepSeek y Groq únicamente para interpretar lo que escribe el cliente (con reglas locales de respaldo). **El recorrido de la PC4 no usa IA**: preparar, despachar, liberar, facturar, conciliar y cobrar son acciones de reglas ejecutadas por personas o por el agente de reglas. El código del recorrido fue desarrollado con asistencia de Claude y revisado y probado por el grupo.

## 9. Agente de Finanzas (Fase 1: FIN-01, 02, 03, 04, 06, 08, 09 y bitácora)

Fuente: «Agente de Finanzas: mapa del área, interacciones y flujos» (GE703, 8 dic 2026). El Agente de Finanzas ocupa el puesto de una persona del área: **decide solo dentro de su facultad** y lo que la excede **sube a la Jefatura de Finanzas** (actor humano externo, con panel propio en la pestaña «Jefatura de Finanzas»). Niveles: N1 consulta, N2 decide dentro de su facultad, N3 ejecuta por reglas, N4 escala con el caso armado. La IA no decide importes, saldos ni aprobaciones.

**Requisito:** ejecutar `sql/07_finanzas.sql` después de 01–06. Crea `public.demo_fin_configurar(uuid)`, que agrega en el esquema de cada simulación: `parametros_finanzas`, `abonos`, `notas_credito`, `casos_finanzas` y `condiciones_facturacion`; las columnas `evento` e `id_documento` en `bitacora_eventos`; `credito_suspendido` en `clientes`, y `expediente`, `regla` y `nivel` en `solicitudes_credito`. Es idempotente.

### Archivos
| Archivo | Rol |
|---|---|
| `lib/finanzas-parametros.js` | Única tabla de topes y decisiones abiertas (valor por defecto y descripción). |
| `lib/finanzas-reglas.js` | Reglas puras, sin base de datos ni IA. |
| `lib/finanzas-eventos.js` | Catálogo de eventos y `registrarEvento` (bitácora inmutable). |
| `lib/finanzas.js` | Acciones del agente y de la Jefatura de Finanzas (repo inyectado). |
| `api/finanzas.js`, `public/finanzas-ui.js` | Panel de la Jefatura de Finanzas. |
| `lib/recorrido.js`, `lib/service.js`, `api/recorrido.js`, `api/gestion.js` | Integración con el recorrido y el crédito existentes. |

### Flujos
- **FIN-01 · Crédito por pedido (N1).** Aplica la regla `línea − deuda vigente ≥ total` y responde SUFICIENTE, INSUFICIENTE (con el saldo disponible y las alternativas contado, anticipo o ampliación) o SUSPENDIDO.
  - Se consulta al elegir pago (`definirPago`) y otra vez al confirmar (`confirmarPedido`). Al confirmar, la deuda se compromete en la misma transacción.
  - Nadie «rechaza» el pedido.
  - SUSPENDIDO ya se puede representar (`clientes.credito_suspendido`) y se activará con FIN-05.
- **FIN-02 · Línea de crédito (N2/N4).** Ya no decide una persona: decide el agente.
  - **Valida:** RUC de 11 dígitos, monto ≤ S/ 1 000 000, plazo ≤ 120 días; una ampliación debe pedir una línea total mayor que la actual.
  - **Arma el expediente:** historial, días de cobro, deuda vigente, facturas vencidas y volumen.
  - **Decide:** dentro de su facultad, oferta. Sobre el tope, con facturas vencidas o sin buen historial, escala a la Jefatura.
  - **La Jefatura** aprueba, contraoferta o rechaza, con motivo obligatorio. Nunca se reduce una línea aprobada.
  - **El cliente acepta** y solo entonces se activa la línea. La oferta vence según `vigencia_oferta_horas`.
- **FIN-03 · Cronograma (N3).** Ante PEDIDO_CONFIRMADO genera los cobros esperados en `pagos`:
  - CONTADO: vence hoy.
  - ANTICIPO: 40 % hoy y 60 % contra la última entrega.
  - CREDITO: vence a los días de plazo (30 por defecto).

  Con la promesa renegociada v2, las fechas se desplazan lo mismo que se movió la entrega. La compuerta financiera está apagada por defecto; encendida (`compuerta_financiera`), `despachar` rechaza el pedido hasta que `pago_previo` acredite el contado o el anticipo (Fase 3).
- **FIN-04 · Facturación (N3/N4).** Solo se factura lo entregado con POD (nombre y hora) y nunca más de `entregado − facturado`. Cada línea lleva precio de lista, descuento aprobado e IGV 18 %.
  - Numera FAC-00N, crea la CxC con su vencimiento y emite FACTURA_EMITIDA (aviso a Comercial).
  - Sin POD o con un exceso, bloquea y deja alerta. `control_facturacion` alerta entregas sin factura por más de 24 h.
  - La condición de facturación la autoriza una sola vez la Jefatura Comercial (`autorizar_condicion_facturacion`). Si no la autorizó, rige el parámetro. Pedir otra condición escala.
- **FIN-06 · Cobros (N3/N4).** Un abono identificado se aplica a la factura que nombra la referencia o, si no, a la más antigua.
  - No supera el saldo, su fecha no es anterior a la factura y, si el pedido era a crédito, libera la deuda vigente.
  - Un abono sin pedido queda POR_IDENTIFICAR y no se aplica; a los 10 días (`revisar_abonos`) se escala.
- **FIN-08 · Discrepancias (N3/N4).** Cada motivo sigue la ruta de la tabla del documento y abre un caso ABIERTA → EN_REVISION → RESUELTA, con responsable, evidencia y bitácora.

  | Motivo | Qué hace el agente |
  |---|---|
  | PRODUCTO_FUERA_DEL_PEDIDO | Bloquea la factura y consulta a Comercial y Almacén. |
  | GUIA_MAYOR_AL_PEDIDO | No factura el excedente y consulta a Transporte y Almacén. |
  | FACTURADO_MAS_QUE_ENTREGADO, FACTURA_NO_COINCIDE_CON_GUIA | Emite la NC por la diferencia si está dentro del tope y resuelve el caso. |
  | FALTANTE_SIN_AUTORIZACION | Deriva a Comercial para la renegociación F8 (deciden el cliente y la Jefatura Comercial). |
  | MONTO_NO_COINCIDE | Recalcula precio, descuento e IGV; fuera de tolerancia, escala. |

  La conciliación usa lo facturado neto de NC. Al re-conciliar no se duplican casos, y se cierran los que ya no aparecen.
- **FIN-09 · Notas de crédito y cancelaciones (N3/N4).**
  - Valida la factura original y que la NC no supere lo facturado menos las NC previas. El motivo es obligatorio.
  - Una NC hasta S/ 2 000 la emite el agente; sobre ese monto, escala.
  - La NC reduce la CxC; lo ya cobrado queda como saldo a favor.
  - Un pedido sin facturar se cancela liberando la reserva, la deuda y los cobros esperados.

### Jefatura de Finanzas
Recibe los casos fuera de facultad con su expediente (casos y solicitudes de crédito escaladas) y los decide. No puede decidir un agente ni quien escaló (regla de oro 5), y el motivo es obligatorio.

Además, la Jefatura:
- fija los topes (evento PARAMETRO_AJUSTADO);
- ve el reporte de decisiones y excepciones;
- puede revertir una decisión del agente: anular una NC o retirar una oferta de línea aún no aceptada.

### Topes (parámetros por confirmar; valores por defecto)
| Tope | Valor por defecto |
|---|---|
| Línea nueva | S/ 50 000 y 45 días |
| Ampliación | +30 % |
| Prórroga (FIN-05) | 15 días, una vez |
| NC, saldo a favor o reembolso | S/ 2 000 por documento |
| Ajuste bancario (FIN-07) | S/ 10 por partida |
| Abono sin identificar | 10 días |
| Lote de pago (FIN-11) | S/ 20 000 |
| Gasto (FIN-15) | S/ 1 000 |
| Tolerancia de conciliación | S/ 0,01 por factura |
| Plazo de crédito por defecto | 30 días |
| Anticipo | 40 % |

### Decisiones abiertas (sección 9), con el valor por defecto del documento detrás de un parámetro
| Decisión | Parámetro y valor |
|---|---|
| 1. Condición de facturación | `modo_facturacion = POR_ENTREGA` |
| 2. Compuerta financiera | `compuerta_financiera = false` |
| 3. Mora | `mora_suspende_credito = true`, `dias_mora_suspension = 30` (se usa en FIN-05) |
| 4. Vigencia de la oferta | `vigencia_oferta_horas = 48` |
| 5. Topes | Tabla anterior |
| 6. Humano superior | Jefatura de Finanzas con panel propio |

### Eventos
- **Entrada:** CONSULTA_CREDITO, SOLICITUD_CREDITO, PEDIDO_CONFIRMADO, DESCUENTO_APROBADO, PROMESA_V2, PREPARACION_CON_FALTANTE, ENTREGA_ACEPTADA, DEVOLUCION_O_MERMA, ABONO_RECIBIDO.
- **Salida:** FACTURA_EMITIDA, ESCALAMIENTO_FINANZAS.
- **Internos:** DECISION_FINANZAS, ALERTA_FINANZAS, DECISION_JEFATURA_FINANZAS, PARAMETRO_AJUSTADO, DECISION_REVERTIDA.
- **Declarados:** ninguno. Con la Fase 3 todos los eventos del catálogo se procesan.

Cada evento queda en `bitacora_eventos` (solo altas) con agente, rol, actor, hora, ID de pedido o documento, nivel y regla aplicada.

### Pruebas
`tests/fin_credito.test.js`, `tests/fin_factura_cobro.test.js` y `tests/fin_excepciones.test.js`, con el caso compartido de 360 cajas de La Alameda en `tests/fin_caso_pc4.mjs`.

## 10. Agente de Finanzas · Fase 2 (FIN-05, FIN-07, FIN-12)

**Requisito:** ejecutar `sql/08_finanzas_fase2.sql` después de `07`. Crea `public.demo_fin2_configurar(uuid)`, que incluye la Fase 1 y agrega `promesas_pago`, `prorrogas`, `extractos_bancarios` y `proyecciones_caja`. Las reglas están en `lib/finanzas-cartera.js` (puras) y las acciones en `lib/finanzas-fase2.js`. El panel de la Jefatura de Finanzas suma la sección «Cartera, banco y caja».

- **FIN-05 · Cartera y cobranza (`revisar_cartera`, proceso diario).**
  - **Antigüedad:** clasifica lo por cobrar en vigente, 1–30, 31–60, 61–90 y más de 90 días.
  - **Recordatorios:** envía uno 3 días antes del vencimiento y otro al vencer, una sola vez cada uno (evento RECORDATORIO_COBRO).
  - **Mora mayor a 30 días:** el crédito queda SUSPENDIDO (FIN-01 lo respeta) y se emite MORA_DETECTADA.
  - **Mora mayor a 60 días:** es crítica y escala a la Jefatura de Finanzas, en un solo caso por cliente.
  - **Al regularizar:** el agente reactiva el crédito.
  - **Indicadores:** calcula el DSO y los días de cobro frente al plazo.
  - **Promesa de pago (`promesa_pago`):** se registra sin cambiar el vencimiento ni la CxC; solo mueve la caja (regla de oro 8).
  - **Prórroga (`prorroga`):** hasta 15 días, una vez por factura, la concede el agente y cambia el vencimiento; una segunda prórroga o más días escalan.
- **FIN-07 · Conciliación bancaria (`conciliar_extracto`).**
  - Cruza el extracto con los cobros del ERP por referencia, importe y fecha (tolerancia de 3 días).
  - Clasifica cada partida: CONCILIADO, SOLO_ERP, SOLO_BANCO, DUPLICADO_BANCO, IMPORTE_DISTINTO o FECHA_FUERA.
  - Arma el puente de diferencias y verifica que el control quede en 0.
  - Acción por clase:

    | Clase | Acción del agente |
    |---|---|
    | SOLO_BANCO | Abono por identificar (FIN-06). |
    | DUPLICADO_BANCO | Reclamo escalado a la Jefatura. |
    | IMPORTE_DISTINTO | Hasta S/ 10 lo ajusta el agente; más, escala. |
    | SOLO_ERP, FECHA_FUERA | El agente lo verifica. |
- **FIN-12 · Caja proyectada (`proyectar_caja`).**
  - **Entradas:** el saldo de cada CxC (en la fecha prometida si hay promesa, si no en su vencimiento; lo vencido entra hoy) y los cobros esperados de lo aún no facturado (FIN-03).
  - **Proyección:** día a día, durante 30 días.
  - **Alerta:** bajo la caja mínima emite ALERTA_CAJA, una sola vez por fecha.
  - **Explicación:** muestra qué evento movió qué importe frente a la proyección anterior.
  - **Saldo inicial:** el último extracto con saldo final, o el que se indique.
  - **Egresos:** las CxP aprobadas con saldo salen en su vencimiento (Fase 3, FIN-10 y FIN-11).

**Parámetros nuevos** (por confirmar; la Jefatura los ajusta):

| Parámetro | Valor |
|---|---|
| `recordatorio_dias_antes` | 3 (dato del documento) |
| `mora_critica_dias` | 60 |
| `banco_tolerancia_dias` | 3 |
| `caja_minima` | 0 (alerta solo si la caja proyectada es negativa) |
| `caja_horizonte_dias` | 30 |

Siguen vigentes `dias_mora_suspension` = 30, `prorroga_max_dias` = 15 y `ajuste_bancario_max` = S/ 10.

**Eventos activados:** PROMESA_PAGO, MORA_DETECTADA, ALERTA_CAJA, RECORDATORIO_COBRO y EXTRACTO_BANCARIO. Los de la Fase 3 (FACTURA_PROVEEDOR, RECEPCION_ACEPTADA, SOLICITUD_GASTO) se activan en la sección 11.

**Pruebas:** `tests/fin_cartera.test.js` y `tests/fin_banco_caja.test.js`, con los ejemplos de S13 (FV de S/ 900 que queda en S/ 300 con 1 día vencido; banco S/ 62 000 frente a ERP S/ 62 360) y el de S14 (pago el día 45, que mueve la proyección y no la contabilidad).

## 11. Agente de Finanzas · Fase 3 (FIN-10, 11, 13, 14, 15 y complementos)

**Requisito:** ejecutar `sql/09_finanzas_fase3.sql` después de `08`. Crea `public.demo_fin3_configurar(uuid)`, que incluye la Fase 2 y agrega `proveedores`, `ordenes_compra`, `recepciones_compra`, `facturas_proveedor`, `cuentas_por_pagar`, `lotes_pago`, `pagos_proveedor`, `solicitudes_gasto`, `asientos` y `cierres_periodo`. Es idempotente. Si no se ejecuta, la aplicación sigue funcionando con la Fase 2 (el panel avisa y no hay egresos).

### Archivos nuevos y modificados
| Archivo | Rol |
|---|---|
| `lib/finanzas-egresos.js` | Reglas puras de FIN-10, FIN-11, FIN-15 y de la revisión periódica de líneas. |
| `lib/finanzas-contable.js` | Reglas puras de FIN-13 (asientos, mayor, cierre) y de FIN-14 (márgenes, tiempos, puentes de variación). |
| `lib/finanzas-fase3.js` | Acciones de la Fase 3 (repo inyectado, sin IA ni SQL). |
| `lib/finanzas-fase2.js` | `abrirCaso` se exporta; la proyección de caja suma los egresos. |
| `lib/finanzas.js`, `lib/recorrido.js` | La Jefatura decide los casos de Fase 3; `despachar` aplica la compuerta financiera. |
| `lib/recorrido-db.js`, `lib/db.js`, `api/finanzas.js`, `public/finanzas-ui.js`, `public/app.js` | Tablas, repo PostgreSQL, API y panel. |

### Flujos
- **FIN-10 · Cuentas por pagar (N3/N4).** Orden de compra (Planeamiento o Mantenimiento) → recepción aceptada de Almacén → factura del proveedor. Cotejo a tres vías en precio y cantidad, con tolerancia (`cotejo_tolerancia_cantidad` y `cotejo_tolerancia_precio_pct`, cero por defecto como en S13) y control de duplicados.
  - Conforme: se aprueba y nace la CxP (con IGV 18 %).
  - Fuera de tolerancia: la factura queda en INCIDENCIA, bloqueada fuera de la propuesta de pago, y el agente pide la corrección al proveedor. La factura corregida (`reemplaza`) cierra el caso. Ejemplo S13: 100 facturadas − 90 recibidas = 10 cajas = S/ 280 sin IGV; con 90 válidas quedan S/ 2 520 (S/ 2 973,60 con IGV).
  - Aprobar la diferencia tal cual solo lo decide la Jefatura (`aprobar_diferencia`).
- **FIN-11 · Pagos (N2/N4).** `proponer_lote` arma el lote con las CxP vencidas o por vencer (`pago_ventana_dias`). El agente autoriza hasta `lote_pago_max`, solo facturas aprobadas, con caja suficiente (`caja_minima`) y proveedor verificado, y emite PAGO_AUTORIZADO. Escalan: sobre el tope, proveedor nuevo, cambio de cuenta bancaria, caja insuficiente o desconocida. Cuando el banco ejecuta, `aplicar_pago` baja la CxP; el cargo se concilia con FIN-07 (una línea del extracto por pago).
  - La Jefatura, al aprobar un lote escalado, deja verificado al proveedor y su cuenta.
- **FIN-15 · Gastos (N2/N4).** Hasta `gasto_max` el agente aprueba y emite la OC; sobre el tope escala. La Jefatura aprueba (nace la OC) o rechaza.
- **FIN-13 · Asientos y cierre (N3/N4).** `contabilizar` genera un asiento por documento (VENTA con costo de ventas, COBRO, NOTA_CREDITO, su reversa si se anula, COMPRA y PAGO_PROVEEDOR). Cada asiento cuadra al céntimo y es idempotente. `preparar_cierre` concilia los auxiliares de CxC y CxP con las cuentas 12 y 42 del mayor, revisa documentos sin contabilizar y casos abiertos, y calcula el estado de resultados y el flujo de efectivo del periodo. **Lo firma una persona** (`firmar_cierre`); un periodo cerrado no admite asientos nuevos (quedan bloqueados con alerta).
  - Cuentas: 10, 12, 21, 69 y 70 son las de S14. Las cuentas 40 (IGV), 42 (CxP) y 60 (compras) son una adición del documento y deben verificarse con el curso.
- **FIN-14 · Indicadores (N1/N3).** `indicadores` calcula días de cobro frente al plazo, antigüedad, días de la constancia a la factura, alertas sin factura, tiempo de resolución de casos, margen realizado por factura frente al mínimo del producto y lo por pagar. `analisis_variacion` reproduce los puentes de S14: utilidad bruta (volumen frente a margen, Ferreycorp) y flujo operativo (Alicorp), también sobre dos periodos contabilizados. Las cifras salen de reglas; no hay IA.
- **FIN-12 · Caja con egresos.** La proyección resta las CxP aprobadas con saldo en su vencimiento.
- **FIN-02 · Revisión periódica (`revisar_lineas`).** Cada `revision_linea_dias` (90) el agente ofrece +`ampliacion_max_pct` a quien tenga `revision_min_facturas` facturas pagadas sin pagos tardíos, sin facturas vencidas y uso de la línea de al menos `revision_uso_min_pct`. Es una oferta: el cliente debe aceptar y la línea nunca se reduce.
- **FIN-03 · Compuerta financiera.** Con `compuerta_financiera` activa, `despachar` rechaza el pedido mientras el contado o el anticipo no estén acreditados. `pago_previo` registra el abono, marca el cobro como PAGADO y libera el pedido. A crédito nunca aplica.

### Parámetros nuevos (por confirmar; la Jefatura los ajusta)
| Parámetro | Valor |
|---|---|
| `cotejo_tolerancia_cantidad` / `cotejo_tolerancia_precio_pct` | 0 / 0 (S13) |
| `pago_ventana_dias` | 7 |
| `revision_linea_dias` / `revision_min_facturas` / `revision_uso_min_pct` | 90 / 3 / 80 |

Ya existían y ahora se usan: `lote_pago_max` (S/ 20 000), `gasto_max` (S/ 1 000), `caja_minima`.

### Eventos activados
FACTURA_PROVEEDOR, RECEPCION_ACEPTADA, SOLICITUD_GASTO, ORDEN_COMPRA, PAGO_AUTORIZADO, ASIENTO_REGISTRADO y CIERRE_PERIODO.

### Demostración de la Semana 15
El botón «Caso demo de egresos (S13)» del panel de la Jefatura de Finanzas recorre el caso: incidencia de 10 cajas, factura corregida y aprobada, y pago escalado por proveedor nuevo. Luego: la Jefatura aprueba el lote → «Aplicar pago del banco» → «Contabilizar» → «Preparar cierre» → «Firmar cierre».

### Pendiente (fuera de esta fase)
- La promesa de pago por el chat (el Agente Comercial interpreta «pago el día 45»): hoy entra por `promesa_pago` de la API.
- La solicitud de crédito desde el chat (mejora A2) y el envío real de los recordatorios al cliente: hoy quedan como evento RECORDATORIO_COBRO.
- OTIF y fill rate cruzados con la facturación en FIN-14.
- Impuestos distintos del IGV (detracciones, retenciones), planillas, deuda financiera y presupuesto.

### Pruebas
`tests/fin_egresos.test.js` (FIN-10, 11, 15 y su efecto en FIN-12 y FIN-07, con el ejemplo de S13) y `tests/fin_contable.test.js` (FIN-13, 14, la revisión periódica y la compuerta; con los números de Ferreycorp y Alicorp de S14).

## 12. Pantallas: quién hace qué (separación de funciones)

| Pantalla | Actor | Qué hace ahí |
|---|---|---|
| Agentes → **Agente de Finanzas** | Agente (opera) | Factura y concilia el pedido; revisa cartera y abonos; proyecta caja; concilia el banco; **maestro de proveedores** (alta y cambio de cuenta); facturas de proveedor en incidencia; propone y aplica lotes de pago; contabiliza, prepara el cierre e indicadores. Funciona aunque no haya un pedido seleccionado. |
| **Jefatura de Finanzas** (pestaña) | Persona (decide) | Solicitudes de crédito y casos escalados por el agente; **firma** del cierre; topes; supervisión de las decisiones del agente (solo lectura) y reversión de una NC. No ejecuta operaciones del agente. |
| Agentes → Agente de Almacén | Almacén | Además del pedido: **recepción de compras** (segunda vía del cotejo). |
| Agentes → Agente de Mantenimiento | Mantenimiento | Órdenes de compra de repuestos y **solicitudes de gasto** (FIN-15). |
| Plan de producción | Planeamiento | Órdenes de compra de insumos desde el catálogo del proveedor. |
| Vista **Proveedor** | Proveedor | Secciones separadas: Mis datos, Mi catálogo, Órdenes de compra, Mis facturas (enviar o corregir) y Mis pagos. **No se da de alta ni cambia su cuenta bancaria**: eso lo hace Finanzas y el primer pago a una cuenta sin verificar lo autoriza la Jefatura. |

El servidor fija el actor de cada acción en `api/finanzas.js`: la Jefatura de Finanzas solo firma `decidir_caso`, `decidir_linea`, `fijar_parametro`, `revertir` y `firmar_cierre`; lo demás queda en la bitácora como Agente de Finanzas o como el área que lo hizo.
