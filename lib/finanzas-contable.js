// Reglas puras del Agente de Finanzas · Fase 3: FIN-13 (asientos por evento y cierre de periodo) y FIN-14 (indicadores y
// análisis de variación). Sin base de datos ni IA. Las cuentas son las del PCGE que usó la clase (S14); las demás
// (40 IGV, 42 cuentas por pagar, 60 compras) son una adición del documento y deben verificarse con el curso.
import {IGV} from './postpedido.js';

const dinero=n=>Math.round((Number(n)+Number.EPSILON)*100)/100;
const soles=n=>`S/ ${dinero(n).toFixed(2)}`;
const f10=f=>String(f).slice(0,10);
export const CUENTAS=Object.freeze({
  10:'Efectivo y equivalentes de efectivo',12:'Cuentas por cobrar comerciales – terceros',21:'Productos terminados',40:'Tributos por pagar (IGV)',
  42:'Cuentas por pagar comerciales – terceros',60:'Compras',69:'Costo de ventas',70:'Ventas'
});
export const periodoDe=fecha=>f10(fecha).slice(0,7);

// ======================= FIN-13 · Asientos =======================
const linea=(cuenta,debe=0,haber=0)=>({cuenta:String(cuenta),debe:dinero(debe),haber:dinero(haber)});
// Un asiento siempre cuadra al céntimo (debe = haber): si no, no se registra.
export function verificarBalance(lineas){
  const d=dinero(lineas.reduce((t,l)=>t+l.debe,0)),h=dinero(lineas.reduce((t,l)=>t+l.haber,0));
  if(d!==h)throw new Error(`El asiento no cuadra: debe ${soles(d)} y haber ${soles(h)}.`);
  if(!(d>0))throw new Error('El asiento no tiene importes.');
  return {debe:d,haber:h};
}
// tipo: VENTA · COBRO · NOTA_CREDITO · COMPRA · PAGO_PROVEEDOR. d trae los importes del documento.
export function armarAsiento(tipo,d){
  let lineas,glosa;
  switch(tipo){
    case 'VENTA':
      lineas=[linea(12,d.total),linea(70,0,d.subtotal),linea(40,0,d.igv)];
      if(d.costo>0)lineas.push(linea(69,d.costo),linea(21,0,d.costo)); // costo de lo entregado (productos.costo × cajas)
      glosa=`Venta ${d.numero}: CxC, ventas e IGV${d.costo>0?'; costo de ventas contra productos terminados':''}`;break;
    case 'COBRO':lineas=[linea(10,d.monto),linea(12,0,d.monto)];glosa=`Cobro ${d.referencia||''}: efectivo contra CxC`.trim();break;
    case 'NOTA_CREDITO':{
      const base=dinero(d.monto/(1+IGV)),igv=dinero(d.monto-base);
      lineas=[linea(70,base),linea(40,igv),linea(12,0,d.monto)];glosa=`Nota de crédito ${d.numero}: reduce ventas, IGV y CxC`;break;}
    case 'REVERSA_NOTA_CREDITO':{
      const base=dinero(d.monto/(1+IGV)),igv=dinero(d.monto-base);
      lineas=[linea(12,d.monto),linea(70,0,base),linea(40,0,igv)];glosa=`Reversa de la nota de crédito ${d.numero} (anulada por la Jefatura)`;break;}
    case 'COMPRA':lineas=[linea(60,d.subtotal),linea(40,d.igv),linea(42,0,d.total)];glosa=`Compra ${d.numero}: compras e IGV contra CxP`;break;
    case 'PAGO_PROVEEDOR':lineas=[linea(42,d.monto),linea(10,0,d.monto)];glosa=`Pago ${d.numero}: CxP contra efectivo`;break;
    default:throw new Error(`Tipo de asiento desconocido: ${tipo}.`);
  }
  const b=verificarBalance(lineas);
  return {tipo,glosa,lineas,...b};
}
// Costo de ventas de una factura: Σ cajas × costo por caja.
export function costoDe(lineas,costos){
  return dinero((lineas||[]).reduce((t,l)=>t+Number(l.cajas)*Number(costos[l.id_producto]?.costo||0),0));
}
// Saldos del mayor a una fecha de corte (hasta). Naturaleza: 'D' deudora (saldo = debe − haber) o 'A' acreedora.
export function saldosMayor(asientos,hasta=null){
  const m={};
  for(const a of asientos){
    if(hasta&&f10(a.fecha)>f10(hasta))continue;
    for(const l of a.lineas){m[l.cuenta]=m[l.cuenta]||{cuenta:l.cuenta,nombre:CUENTAS[l.cuenta]||'',debe:0,haber:0};m[l.cuenta].debe=dinero(m[l.cuenta].debe+l.debe);m[l.cuenta].haber=dinero(m[l.cuenta].haber+l.haber);}
  }
  for(const c of Object.values(m))c.saldo=dinero(c.debe-c.haber);
  return m;
}
// Conciliación de los auxiliares (CxC, CxP) con sus cuentas de control del mayor (paso del cierre).
export function conciliarAuxiliares({mayor,cxc_saldo,cxp_saldo}){
  const g12=mayor[12]?.saldo||0,g42=dinero(-(mayor[42]?.saldo||0));
  const filas=[
    {cuenta:'12',nombre:CUENTAS[12],mayor:g12,auxiliar:dinero(cxc_saldo)},
    {cuenta:'42',nombre:CUENTAS[42],mayor:g42,auxiliar:dinero(cxp_saldo)}
  ].map(f=>({...f,diferencia:dinero(f.mayor-f.auxiliar),cuadra:dinero(f.mayor-f.auxiliar)===0}));
  return {filas,cuadra:filas.every(f=>f.cuadra),regla:'FIN-13: los auxiliares de CxC y CxP deben coincidir con sus cuentas de control del mayor.'};
}
const suma10=(asientos,lado)=>dinero(asientos.reduce((t,a)=>t+a.lineas.filter(l=>l.cuenta==='10').reduce((x,l)=>x+l[lado],0),0));
// Estado de resultados simplificado y flujo de efectivo (NIC 7) del periodo, a partir de los asientos.
export function estadosDelPeriodo(asientos,periodo){
  const del=asientos.filter(a=>a.periodo===periodo);
  const suma=(cuenta,lado)=>dinero(del.reduce((t,a)=>t+a.lineas.filter(l=>l.cuenta===String(cuenta)).reduce((x,l)=>x+l[lado],0),0));
  const ventas=dinero(suma(70,'haber')-suma(70,'debe')),costo=dinero(suma(69,'debe')-suma(69,'haber')),utilidad_bruta=dinero(ventas-costo);
  // El flujo se lee del efectivo (cuenta 10): cobros = debe de los asientos COBRO; pagos = haber de los asientos PAGO_PROVEEDOR.
  const cobros=suma10(del.filter(a=>a.tipo==='COBRO'),'debe'),pagos=suma10(del.filter(a=>a.tipo==='PAGO_PROVEEDOR'),'haber');
  return {periodo,resultados:{ventas,costo_ventas:costo,utilidad_bruta,margen_bruto_pct:ventas?dinero(utilidad_bruta/ventas*100):null},
    flujo_efectivo:{cobros_clientes:cobros,pagos_proveedores:pagos,flujo_operativo:dinero(cobros-pagos)},asientos:del.length};
}
// Un periodo se puede cerrar si todo cuadra, no hay documentos sin contabilizar ni casos abiertos; firma una persona.
export function evaluarCierre({auxiliares,pendientes_contabilizar=0,casos_abiertos=0}){
  const motivos=[];
  if(!auxiliares.cuadra)motivos.push('Los auxiliares no coinciden con el mayor.');
  if(pendientes_contabilizar>0)motivos.push(`${pendientes_contabilizar} documento(s) sin contabilizar.`);
  if(casos_abiertos>0)motivos.push(`${casos_abiertos} caso(s) de Finanzas abiertos.`);
  return {puede_firmarse:!motivos.length,motivos,regla:'FIN-13: el agente prepara el cierre; lo firma una persona responsable (Jefatura de Finanzas o contador).'};
}
export function validarFirmaCierre({firmante}){
  const f=String(firmante||'').trim();
  if(!f)throw new Error('Indica quién firma el cierre.');
  if(/agente/i.test(f))throw new Error('El cierre del periodo lo firma una persona responsable, no un agente.');
  return f;
}

// ======================= FIN-14 · Indicadores y análisis de variación =======================
// Margen realizado de una factura por producto frente al mínimo del producto (sql/02: 15 %, 15 % y 25 %).
export function margenFactura({lineas,costos}){
  const por=new Map();
  for(const l of lineas||[]){
    const v=por.get(l.id_producto)||{id_producto:l.id_producto,ventas:0,costo:0};
    v.ventas=dinero(v.ventas+Number(l.subtotal??Number(l.cajas)*Number(l.precio_unitario)*(1-Number(l.descuento_pct||0)/100)));
    v.costo=dinero(v.costo+Number(l.cajas)*Number(costos[l.id_producto]?.costo||0));
    por.set(l.id_producto,v);
  }
  return [...por.values()].map(v=>{const margen=v.ventas?dinero((v.ventas-v.costo)/v.ventas*100):null,minimo=Number(costos[v.id_producto]?.margen_minimo??0);
    return {...v,margen_pct:margen,margen_minimo_pct:minimo,bajo_minimo:margen!==null&&margen<minimo};});
}
const horas=(a,b)=>(Date.parse(b)-Date.parse(a))/36e5;
export const promedio=a=>a.length?Math.round(a.reduce((x,y)=>x+y,0)/a.length*10)/10:null;
// Tiempo de respuesta (horas) entre dos marcas de tiempo, para casos y solicitudes ya resueltos.
export function tiemposRespuesta(items,desde='creado_en',hasta='resuelto_en'){
  return promedio(items.filter(i=>i[desde]&&i[hasta]).map(i=>horas(i[desde],i[hasta])));
}
// Puente de la utilidad bruta (Ferreycorp, S14): efecto volumen al margen anterior y efecto margen sobre las ventas nuevas.
export function variacionUtilidadBruta({ventas0,utilidad0,ventas1,utilidad1}){
  if(!(ventas0>0)||!(ventas1>0))throw new Error('Las ventas de ambos periodos deben ser mayores que cero.');
  const m0=utilidad0/ventas0,m1=utilidad1/ventas1;
  const volumen=dinero((ventas1-ventas0)*m0),margen=dinero((m1-m0)*ventas1),total=dinero(utilidad1-utilidad0);
  return {margen0_pct:dinero(m0*100),margen1_pct:dinero(m1*100),efecto_volumen:volumen,efecto_margen:margen,variacion:total,control:dinero(total-volumen-margen),
    explicacion:`La utilidad bruta ${total>=0?'subió':'bajó'} ${soles(Math.abs(total))}: las ventas movieron ${soles(volumen)} al margen anterior y el cambio de margen (${dinero(m0*100)} % → ${dinero(m1*100)} %) movió ${soles(margen)}. `+
      'El cálculo agregado no separa tipo de cambio de mezcla de ventas: pide los datos por línea de producto.'};
}
// Puente del flujo operativo (Alicorp, S14): cada rubro es la diferencia entre periodos (+ entra, − sale).
export function variacionFlujoOperativo({rubros}){
  const lista=Object.entries(rubros).map(([rubro,v])=>({rubro,variacion:dinero(v)}));
  const total=dinero(lista.reduce((t,r)=>t+r.variacion,0));
  const mayor=[...lista].sort((a,b)=>Math.abs(b.variacion)-Math.abs(a.variacion))[0];
  return {rubros:lista,variacion_flujo_operativo:total,rubro_mayor:mayor?.rubro||null,
    explicacion:`El flujo operativo varió ${soles(total)}; el rubro de mayor peso fue «${mayor?.rubro}» (${soles(mayor?.variacion||0)}).`};
}
