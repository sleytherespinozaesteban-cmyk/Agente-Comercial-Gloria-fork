// Facultades y topes del Agente de Finanzas (sección 5 del documento) y decisiones abiertas (sección 9).
// UNA sola tabla: todos son parámetros "por confirmar", no constantes. La Jefatura de Finanzas los ajusta desde su panel
// (se guardan en parametros_finanzas del esquema de la simulación y se superponen a estos valores por defecto).
// Sin base de datos ni IA.

export const PARAMETROS_FINANZAS=Object.freeze({
  // ---- Topes de facultad (sección 5) ----
  linea_nueva_max_monto:{valor:50000,tipo:'monto',flujo:'FIN-02',descripcion:'Línea de crédito nueva: el agente decide hasta este monto (S/).'},
  linea_nueva_max_plazo_dias:{valor:45,tipo:'dias',flujo:'FIN-02',descripcion:'Línea de crédito nueva: el agente decide hasta este plazo (días).'},
  ampliacion_max_pct:{valor:30,tipo:'pct',flujo:'FIN-02',descripcion:'Ampliación de línea: el agente decide hasta este % sobre la línea vigente, con buen historial.'},
  prorroga_max_dias:{valor:15,tipo:'dias',flujo:'FIN-05',descripcion:'Prórroga de vencimiento: el agente concede hasta estos días, una vez por factura.'},
  nc_max_monto:{valor:2000,tipo:'monto',flujo:'FIN-09',descripcion:'Nota de crédito, saldo a favor o reembolso: el agente decide hasta este monto por documento (S/).'},
  ajuste_bancario_max:{valor:10,tipo:'monto',flujo:'FIN-07',descripcion:'Ajuste bancario por partida que el agente registra solo (S/).'},
  abono_sin_identificar_dias:{valor:10,tipo:'dias',flujo:'FIN-06',descripcion:'Días que un abono puede quedar "por identificar" antes de escalar a la Jefatura de Finanzas.'},
  lote_pago_max:{valor:20000,tipo:'monto',flujo:'FIN-11',descripcion:'Lote de pago a proveedores que el agente autoriza solo (S/).'},
  gasto_max:{valor:1000,tipo:'monto',flujo:'FIN-15',descripcion:'Solicitud de gasto que el agente aprueba sola (S/).'},
  // ---- Política de crédito (FIN-02) ----
  credito_monto_max_solicitud:{valor:1000000,tipo:'monto',flujo:'FIN-02',descripcion:'Monto máximo que se puede solicitar (validación de la solicitud).'},
  credito_plazo_max_solicitud:{valor:120,tipo:'dias',flujo:'FIN-02',descripcion:'Plazo máximo que se puede solicitar (validación de la solicitud).'},
  sla_respuesta_horas:{valor:24,tipo:'horas',flujo:'FIN-02',descripcion:'Tiempo máximo de respuesta de las Jefaturas (horas corridas).'},
  vigencia_oferta_horas:{valor:48,tipo:'horas',flujo:'FIN-02',descripcion:'Vigencia de una oferta de línea (horas hábiles). Decisión abierta 4.'},
  plazo_credito_defecto_dias:{valor:30,tipo:'dias',flujo:'FIN-03',descripcion:'Plazo del crédito cuando el cliente no tiene uno definido.'},
  anticipo_pct:{valor:40,tipo:'pct',flujo:'FIN-03',descripcion:'Porcentaje del anticipo; el resto se cobra contra entrega.'},
  // ---- Decisiones abiertas (sección 9), con el valor por defecto que propone el documento ----
  modo_facturacion:{valor:'POR_ENTREGA',tipo:'opcion',opciones:['POR_ENTREGA','ENTREGA_COMPLETA'],flujo:'FIN-04',descripcion:'Condición de facturación: cada entrega aceptada (autorizada una vez por Jefatura Comercial al confirmar) o solo con entrega completa. Decisión abierta 1.'},
  compuerta_financiera:{valor:false,tipo:'booleano',flujo:'FIN-03',descripcion:'Si está activa, contado y anticipo deben acreditarse antes de despachar. Decisión abierta 2 (apagada por defecto).'},
  mora_suspende_credito:{valor:true,tipo:'booleano',flujo:'FIN-05',descripcion:'La mora suspende el uso del crédito. Decisión abierta 3.'},
  dias_mora_suspension:{valor:30,tipo:'dias',flujo:'FIN-05',descripcion:'Días de mora a partir de los cuales el crédito queda SUSPENDIDO. Decisión abierta 3 (por confirmar).'},
  aplicar_a_mas_antigua:{valor:true,tipo:'booleano',flujo:'FIN-06',descripcion:'Con varias facturas abiertas, el abono se aplica a la más antigua salvo que la referencia indique otra.'},
  alerta_sin_factura_horas:{valor:24,tipo:'horas',flujo:'FIN-04',descripcion:'Alerta de pedidos con entrega aceptada y sin factura por más de estas horas.'},
  tolerancia_monto_por_factura:{valor:0.01,tipo:'monto',flujo:'FIN-08',descripcion:'Tolerancia de redondeo por factura en la conciliación (S/). Fuera de ella, MONTO_NO_COINCIDE escala.'},
  // ---- Fase 2 (FIN-05, FIN-07, FIN-12). Los marcados «por confirmar» no tienen valor en el documento. ----
  recordatorio_dias_antes:{valor:3,tipo:'dias',flujo:'FIN-05',descripcion:'Días antes del vencimiento en que se envía el recordatorio de pago.'},
  mora_critica_dias:{valor:60,tipo:'dias',flujo:'FIN-05',descripcion:'Días de mora a partir de los cuales la mora es crítica y escala a la Jefatura de Finanzas (por confirmar).'},
  banco_tolerancia_dias:{valor:3,tipo:'dias',flujo:'FIN-07',descripcion:'Diferencia de días entre banco y ERP aceptada al conciliar; más días = «Fecha fuera» (por confirmar).'},
  caja_minima:{valor:0,tipo:'monto',flujo:'FIN-12',descripcion:'Caja mínima de la proyección: por debajo se emite ALERTA_CAJA. Decisión abierta 9 (por confirmar; 0 = alerta solo si la caja proyectada es negativa).'},
  caja_horizonte_dias:{valor:30,tipo:'dias',flujo:'FIN-12',descripcion:'Días que cubre la proyección de caja (por confirmar).'},
  // ---- Fase 3 (FIN-10, FIN-11, FIN-02 revisión). Sin valor en el documento salvo la tolerancia cero de S13. ----
  cotejo_tolerancia_cantidad:{valor:0,tipo:'monto',flujo:'FIN-10',descripcion:'Tolerancia del cotejo a tres vías en cantidad (unidades). S13 usa tolerancia cero. Decisión abierta 9.'},
  cotejo_tolerancia_precio_pct:{valor:0,tipo:'pct',flujo:'FIN-10',descripcion:'Tolerancia del cotejo a tres vías en precio unitario (%). S13 usa tolerancia cero. Decisión abierta 9.'},
  pago_ventana_dias:{valor:7,tipo:'dias',flujo:'FIN-11',descripcion:'El lote de pago incluye las facturas vencidas o que vencen dentro de estos días (por confirmar).'},
  revision_linea_dias:{valor:90,tipo:'dias',flujo:'FIN-02',descripcion:'Periodicidad de la revisión de líneas de crédito (trimestral, según el documento).'},
  revision_min_facturas:{valor:3,tipo:'dias',flujo:'FIN-02',descripcion:'Facturas pagadas, sin pagos tardíos, que se exigen para ofrecer un aumento en la revisión periódica (por confirmar).'},
  revision_uso_min_pct:{valor:80,tipo:'pct',flujo:'FIN-02',descripcion:'Uso mínimo de la línea (deuda ÷ línea) para ofrecer un aumento en la revisión periódica (por confirmar).'}
});

// Valores efectivos = por defecto + los que fijó la Jefatura de Finanzas.
export function parametrosEfectivos(ajustes={}){
  const r={};
  for(const [k,p] of Object.entries(PARAMETROS_FINANZAS))r[k]=Object.hasOwn(ajustes,k)?ajustes[k]:p.valor;
  return r;
}

// Valida un ajuste de la Jefatura de Finanzas. Devuelve el valor normalizado o lanza un error en español.
export function validarParametro(clave,valor){
  const p=PARAMETROS_FINANZAS[clave];
  if(!p)throw new Error(`El parámetro «${clave}» no existe.`);
  if(p.tipo==='booleano'){
    if(typeof valor==='boolean')return valor;
    if(valor==='true'||valor==='false')return valor==='true';
    throw new Error(`«${clave}» debe ser verdadero o falso.`);
  }
  if(p.tipo==='opcion'){
    if(!p.opciones.includes(valor))throw new Error(`«${clave}» debe ser uno de: ${p.opciones.join(', ')}.`);
    return valor;
  }
  const n=Number(valor);
  if(!Number.isFinite(n)||n<0)throw new Error(`«${clave}» debe ser un número no negativo.`);
  if(p.tipo==='pct'&&n>100)throw new Error(`«${clave}» es un porcentaje: no puede superar 100.`);
  if((p.tipo==='dias'||p.tipo==='horas')&&!Number.isInteger(n))throw new Error(`«${clave}» debe ser un número entero.`);
  return n;
}

// Lista para el panel de la Jefatura de Finanzas.
export function listarParametros(ajustes={}){
  return Object.entries(PARAMETROS_FINANZAS).map(([clave,p])=>({clave,valor:Object.hasOwn(ajustes,clave)?ajustes[clave]:p.valor,defecto:p.valor,tipo:p.tipo,opciones:p.opciones||null,flujo:p.flujo,descripcion:p.descripcion,ajustado:Object.hasOwn(ajustes,clave)}));
}
