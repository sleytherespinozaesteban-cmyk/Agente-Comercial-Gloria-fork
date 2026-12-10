import {consulta} from '../lib/db.js';
import { enSimulacion } from '../lib/db.js';
import {respuesta,errorJson,metodo,falla} from '../lib/http.js';
import {listarAprobaciones,decidirCredito,decidirDescuento} from '../lib/service.js';
// Paneles de personas: Jefatura Comercial (descuentos) y Jefatura de Finanzas (líneas de crédito escaladas por el Agente de Finanzas).
// 'finanzas' se mantiene como alias de 'jefatura_finanzas' para no romper la interfaz existente.
async function atender(req,res){
  try{
    metodo(req,['GET','POST']);
    await consulta('SELECT public.demo_fin_configurar($1::uuid)',[req.headers['x-demo-session']]);
    let rol=req.method==='GET'?req.query?.rol:req.body?.rol;
    if(rol==='jefatura_finanzas')rol='finanzas';
    if(!['finanzas','jefatura'].includes(rol))falla('Selecciona Jefatura de Finanzas o Jefatura Comercial.');
    if(req.method==='GET')return respuesta(res,200,{ok:true,solicitudes:await listarAprobaciones(rol)});
    const x=req.body||{};
    const resultado=rol==='finanzas'?
      await decidirCredito(x.id_solicitud,x.decision,x.monto,x.plazo_dias,x.comentario,'Jefatura de Finanzas (demo)'):
      await decidirDescuento(x.id_solicitud,x.decision,x.porcentaje,x.comentario);
    respuesta(res,200,{ok:true,resultado});
  }catch(err){errorJson(res,err);}
}

// Las operaciones comerciales, el historial y las aprobaciones pertenecen a la sesión de esta pestaña.
export default async function handler(req,res){
  try {
    await enSimulacion(req,()=>atender(req,res));
  }catch(err){errorJson(res,err);}
}
