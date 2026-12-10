// Datos para las Jefaturas (mora, margen realizado, SLA) y reactivación del crédito al cobrar.
import {evaluarMora} from './finanzas-cartera.js';
import {margenFactura} from './finanzas-contable.js';
import {registrarEvento} from './finanzas-eventos.js';

export function enriquecerSolicitudes(filas,{cuentas=[],facturas=[],productos=[],hoy,sla_horas,ahora=Date.now()}){
  const costos=Object.fromEntries(productos.map(p=>[p.id_producto,p]));
  return filas.map(s=>{
    const vencido=cuentas.filter(c=>c.id_cliente===s.id_cliente&&Number(c.saldo)>0&&String(c.vencimiento).slice(0,10)<hoy).reduce((t,c)=>t+Number(c.saldo),0);
    const m=margenFactura({lineas:facturas.filter(f=>f.id_cliente===s.id_cliente).flatMap(f=>f.lineas||[]),costos});
    const ventas=m.reduce((t,x)=>t+x.ventas,0),costo=m.reduce((t,x)=>t+x.costo,0);
    const horas=Math.floor((ahora-new Date(s.creado_en).getTime())/36e5);
    const pendiente=['PENDIENTE_JEFATURA','ESCALADA_JEFATURA_FINANZAS','PENDIENTE_FINANZAS'].includes(s.estado);
    return {...s,monto_vencido:Math.round(vencido*100)/100,margen_realizado:ventas?Math.round((ventas-costo)/ventas*1000)/10:null,
      horas_espera:pendiente?horas:null,sla_vencido:pendiente&&horas>sla_horas};
  });
}

export async function reactivarSiRegulariza(repo,id_cliente,hoy,P){
  if(!(await repo.cliente(id_cliente))?.credito_suspendido)return false;
  const cuentas=(await repo.cartera()).filter(c=>c.id_cliente===id_cliente);
  const m=evaluarMora({cuentas,hoy,suspendido:true},P);
  if(m.accion!=='REACTIVAR')return false;
  await repo.suspenderCredito(id_cliente,false,null);
  await registrarEvento(repo,{evento:'DECISION_FINANZAS',id_documento:id_cliente,accion:'Crédito reactivado al cobrar lo vencido',regla:m.regla,nivel:'N3',hoy});
  return true;
}
