// Eventos que conectan al Agente de Finanzas con los demás agentes (sección 4 del documento). Sin bus: cada evento es un
// registro inmutable en bitacora_eventos con agente, rol, actor, hora, ID de pedido o documento, nivel y regla aplicada.
// Fase 3: FACTURA_PROVEEDOR, RECEPCION_ACEPTADA y SOLICITUD_GASTO ya se procesan (FIN-10 y FIN-15).

export const EVENTOS_FINANZAS=Object.freeze({
  // Entrada
  CONSULTA_CREDITO:{direccion:'ENTRADA',emisor:'Comercial',flujos:['FIN-01'],fase:1},
  SOLICITUD_CREDITO:{direccion:'ENTRADA',emisor:'Comercial',flujos:['FIN-02'],fase:1},
  PEDIDO_CONFIRMADO:{direccion:'ENTRADA',emisor:'Comercial',flujos:['FIN-03','FIN-12'],fase:1},
  DESCUENTO_APROBADO:{direccion:'ENTRADA',emisor:'Jefatura Comercial',flujos:['FIN-04'],fase:1},
  PROMESA_V2:{direccion:'ENTRADA',emisor:'Jefatura Comercial',flujos:['FIN-03'],fase:1},
  PREPARACION_CON_FALTANTE:{direccion:'ENTRADA',emisor:'Almacén',flujos:['FIN-04','FIN-12'],fase:1},
  ENTREGA_ACEPTADA:{direccion:'ENTRADA',emisor:'Transporte',flujos:['FIN-04'],fase:1},
  DEVOLUCION_O_MERMA:{direccion:'ENTRADA',emisor:'Almacén / Calidad',flujos:['FIN-09'],fase:1},
  ABONO_RECIBIDO:{direccion:'ENTRADA',emisor:'Banco',flujos:['FIN-06','FIN-07'],fase:1},
  PROMESA_PAGO:{direccion:'ENTRADA',emisor:'Comercial',flujos:['FIN-05','FIN-12'],fase:2},
  EXTRACTO_BANCARIO:{direccion:'ENTRADA',emisor:'Banco',flujos:['FIN-07'],fase:2},
  FACTURA_PROVEEDOR:{direccion:'ENTRADA',emisor:'Proveedor',flujos:['FIN-10'],fase:3},
  RECEPCION_ACEPTADA:{direccion:'ENTRADA',emisor:'Almacén',flujos:['FIN-10'],fase:3},
  SOLICITUD_GASTO:{direccion:'ENTRADA',emisor:'Mantenimiento',flujos:['FIN-15'],fase:3},
  ORDEN_COMPRA:{direccion:'ENTRADA',emisor:'Planeamiento / Mantenimiento',flujos:['FIN-10','FIN-15'],fase:3},
  // Salida
  FACTURA_EMITIDA:{direccion:'SALIDA',receptor:'Comercial',flujos:['FIN-04'],fase:1},
  ESCALAMIENTO_FINANZAS:{direccion:'SALIDA',receptor:'Jefatura de Finanzas',flujos:['FIN-02','FIN-04','FIN-06','FIN-08','FIN-09','FIN-05','FIN-07','FIN-10','FIN-11','FIN-13','FIN-15'],fase:1},
  MORA_DETECTADA:{direccion:'SALIDA',receptor:'Comercial, Jefatura Comercial',flujos:['FIN-05'],fase:2},
  RECORDATORIO_COBRO:{direccion:'SALIDA',receptor:'Cliente (vía Comercial)',flujos:['FIN-05'],fase:2},
  ALERTA_CAJA:{direccion:'SALIDA',receptor:'Jefatura de Finanzas, Jefatura Comercial',flujos:['FIN-12'],fase:2},
  PAGO_AUTORIZADO:{direccion:'SALIDA',receptor:'Banco',flujos:['FIN-11'],fase:3},
  // Internos del agente (decisiones y controles que también quedan en bitácora)
  DECISION_FINANZAS:{direccion:'INTERNO',flujos:['FIN-01','FIN-02','FIN-03','FIN-04','FIN-05','FIN-06','FIN-07','FIN-08','FIN-09','FIN-10','FIN-11','FIN-15'],fase:1},
  ALERTA_FINANZAS:{direccion:'INTERNO',flujos:['FIN-04','FIN-06','FIN-08','FIN-10'],fase:1},
  DECISION_JEFATURA_FINANZAS:{direccion:'INTERNO',flujos:['FIN-02','FIN-06','FIN-08','FIN-09'],fase:1},
  PARAMETRO_AJUSTADO:{direccion:'INTERNO',flujos:[],fase:1},
  ASIENTO_REGISTRADO:{direccion:'INTERNO',flujos:['FIN-13'],fase:3},
  CIERRE_PERIODO:{direccion:'INTERNO',flujos:['FIN-13'],fase:3},
  DECISION_REVERTIDA:{direccion:'INTERNO',flujos:[],fase:1}
});

// Escribe el evento en la bitácora (solo altas). id_pedido puede faltar (abono sin identificar): entonces va id_documento.
export async function registrarEvento(repo,{evento,id_pedido=null,id_documento=null,agente='Agente de Finanzas',rol='Finanzas',actor='Agente de Finanzas',accion,regla=null,nivel=null,detalle={},hoy=null}){
  const def=EVENTOS_FINANZAS[evento];
  if(!def)throw new Error(`Evento no reconocido: ${evento}.`);
  if(def.declarado)throw new Error(`El evento ${evento} está declarado para la fase ${def.fase} y aún no se procesa.`);
  if(!id_pedido&&!id_documento)throw new Error('Todo evento viaja con el ID de pedido o de documento.');
  return repo.insertar('bitacora_eventos',{id_pedido,id_documento,agente,rol,actor,accion:accion||evento,evento,
    detalle:{...detalle,evento,regla,nivel,id_documento},fecha_sim:hoy});
}
