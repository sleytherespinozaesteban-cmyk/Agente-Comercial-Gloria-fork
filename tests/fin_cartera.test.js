// Agente de Finanzas · FIN-05: cartera, recordatorios, promesas de pago, mora (suspender / reactivar / escalar), prórrogas e indicadores.
import test from 'node:test';
import assert from 'node:assert/strict';
import {facturar,recibirAbono} from '../lib/recorrido.js';
import {consultarCredito,decidirEscalamiento} from '../lib/finanzas.js';
import {revisarCartera,registrarPromesaPago,solicitarProrroga} from '../lib/finanzas-fase2.js';
import {antiguedad,tramo,recordatoriosPendientes,evaluarMora,validarPromesaPago,evaluarProrroga,indicadoresCobro} from '../lib/finanzas-cartera.js';
import {parametrosEfectivos} from '../lib/finanzas-parametros.js';
import {casoPC4,entregar340,ID} from './fin_caso_pc4.mjs';

const P=parametrosEfectivos();
async function conFactura(){
  const repo=casoPC4();
  repo.clientes.push({id_cliente:'CLI-LA-001',razon_social:'La Alameda',ruc:'20100000001',linea_credito:30000,deuda_vigente:24260.8,plazo_credito_dias:30,credito_suspendido:false});
  const h=await entregar340(repo);
  const f=await facturar(repo,h); // FAC-001 del 14/12/2026, vence el 13/01/2027
  return {repo,h,cxc:f.cuenta_por_cobrar};
}

test('Reglas FIN-05: antigüedad por tramos y recordatorios una sola vez',()=>{
  const hoy='2027-03-01';
  assert.equal(tramo('2027-03-01',hoy),'VIGENTE');assert.equal(tramo('2027-02-28',hoy),'1-30');assert.equal(tramo('2026-12-01',hoy),'61-90');assert.equal(tramo('2026-10-01',hoy),'MAS_90');
  const a=antiguedad([{saldo:100,vencimiento:'2027-03-05'},{saldo:300,vencimiento:'2027-02-20'},{saldo:0,vencimiento:'2026-01-01'}],hoy);
  assert.equal(a.total,400);assert.equal(a.vencido,300);assert.equal(a.tramos['1-30'].cuentas,1);
  const c=[{id:'c1',numero:'FAC-001',saldo:100,vencimiento:'2027-03-04'}];
  assert.equal(recordatoriosPendientes(c,hoy,[],P)[0].tipo,'PREVIO');
  assert.equal(recordatoriosPendientes(c,hoy,['c1:PREVIO'],P).length,0);
  assert.equal(recordatoriosPendientes(c,'2027-03-05',['c1:PREVIO'],P)[0].tipo,'VENCIDA');
});

test('Reglas FIN-05: mora suspende sobre 30 días, escala sobre 60, reactiva al regularizar',()=>{
  const c=d=>[{saldo:500,vencimiento:'2027-01-01'}].map(x=>({...x,vencimiento:x.vencimiento})),hoy=d=>new Date(Date.parse('2027-01-01')+d*864e5).toISOString().slice(0,10);
  assert.equal(evaluarMora({cuentas:c(),hoy:hoy(30)},P).accion,null);
  assert.equal(evaluarMora({cuentas:c(),hoy:hoy(31)},P).accion,'SUSPENDER');
  const crit=evaluarMora({cuentas:c(),hoy:hoy(61),suspendido:true},P);
  assert.equal(crit.accion,'ESCALAR_CRITICA');
  assert.equal(evaluarMora({cuentas:[],hoy:hoy(61),suspendido:true},P).accion,'REACTIVAR');
  assert.equal(evaluarMora({cuentas:c(),hoy:hoy(31)},{...P,mora_suspende_credito:false}).accion,null);
});

test('Reglas FIN-05: promesa no cambia el vencimiento; prórroga ≤ 15 días una vez; DSO',()=>{
  assert.throws(()=>validarPromesaPago({fecha:'2027-01-01',saldo:100,hoy:'2027-01-05'}),/pasado/);
  assert.throws(()=>validarPromesaPago({fecha:'2027-02-01',monto:101,saldo:100,hoy:'2027-01-05'}),/no superar el saldo/);
  assert.equal(validarPromesaPago({fecha:'2027-02-01',saldo:100,hoy:'2027-01-05'}).monto,100);
  assert.equal(evaluarProrroga({dias:15,vencimiento:'2027-01-13'},P).vencimiento_nuevo,'2027-01-28');
  assert.equal(evaluarProrroga({dias:16,vencimiento:'2027-01-13'},P).decision,'ESCALAR');
  assert.equal(evaluarProrroga({dias:5,previas:1,vencimiento:'2027-01-13'},P).decision,'ESCALAR');
  const i=indicadoresCobro({hoy:'2027-01-31',facturas:[{fecha:'2027-01-01',vencimiento:'2027-01-31',total:1000,saldo:0,fecha_pago:'2027-01-21'},{fecha:'2027-01-01',vencimiento:'2027-01-31',total:1000,saldo:500}]});
  assert.equal(i.dso,8);assert.equal(i.dias_cobro_promedio,20);assert.equal(i.plazo_promedio,30);
});

test('FIN-05 ejemplo S13: FV de S/ 900 con abono de S/ 600 queda S/ 300 con 1 día vencido',()=>{
  const a=antiguedad([{saldo:300,vencimiento:'2026-12-06'}],'2026-12-07');
  assert.equal(a.tramos['1-30'].saldo,300);assert.equal(a.vencido,300);
});

test('FIN-05 proceso diario: recordatorio previo, vencido, mora → SUSPENDIDO (FIN-01 lo respeta) → crítica escala → pago reactiva',async()=>{
  const {repo,h}=await conFactura();
  let r=await revisarCartera(repo,{hoy:'2027-01-11'});
  assert.equal(r.recordatorios[0].tipo,'PREVIO');
  assert.equal((await revisarCartera(repo,{hoy:'2027-01-12'})).recordatorios.length,0); // una sola vez
  assert.equal((await revisarCartera(repo,{hoy:'2027-01-14'})).recordatorios[0].tipo,'VENCIDA');
  r=await revisarCartera(repo,{hoy:'2027-02-13'}); // 31 días de mora
  assert.equal(r.mora[0].accion,'SUSPENDER');
  assert.equal(repo.clientes[0].credito_suspendido,true);
  assert.ok(repo.tablas.bitacora_eventos.some(e=>e.evento==='MORA_DETECTADA'));
  assert.equal((await consultarCredito(repo,{id_cliente:'CLI-LA-001',total:10,hoy:'2027-02-13'})).resultado,'SUSPENDIDO');
  r=await revisarCartera(repo,{hoy:'2027-03-15'}); // 61 días: mora crítica
  const caso=repo.tablas.casos_finanzas.find(c=>c.tipo==='MORA_CRITICA');
  assert.equal(caso.responsable,'Jefatura de Finanzas');
  await revisarCartera(repo,{hoy:'2027-03-16'});
  assert.equal(repo.tablas.casos_finanzas.filter(c=>c.tipo==='MORA_CRITICA').length,1); // no duplica
  await recibirAbono(repo,{...h,monto:24260.8,fecha:'2027-03-16',hoy:'2027-03-16'});
  // Se reactiva en el mismo cobro, sin esperar al proceso diario.
  assert.equal(repo.clientes[0].credito_suspendido,false);
  r=await revisarCartera(repo,{hoy:'2027-03-17'});
  assert.equal(r.indicadores.dias_cobro_promedio,92);
});

test('PROMESA_PAGO: se registra sin cambiar el vencimiento ni la CxC',async()=>{
  const {repo,cxc}=await conFactura();
  const r=await registrarPromesaPago(repo,{id_cxc:cxc.id,fecha:'2027-01-28',hoy:'2027-01-05'});
  assert.equal(r.vencimiento,'2027-01-13');
  assert.equal(repo.tablas.cuentas_por_cobrar[0].vencimiento,'2027-01-13');assert.equal(repo.tablas.cuentas_por_cobrar[0].saldo,24260.8);
  const e=repo.tablas.bitacora_eventos.at(-1);assert.equal(e.evento,'PROMESA_PAGO');assert.match(e.detalle.regla,/Regla de oro 8/);
});

test('Prórroga: el agente concede 15 días una vez; la segunda escala y la decide la Jefatura',async()=>{
  const {repo,cxc}=await conFactura();
  const a=await solicitarProrroga(repo,{id_cxc:cxc.id,dias:15,hoy:'2027-01-10'});
  assert.equal(a.decision,'CONCEDER');assert.equal(repo.tablas.cuentas_por_cobrar[0].vencimiento,'2027-01-28');
  const b=await solicitarProrroga(repo,{id_cxc:cxc.id,dias:5,hoy:'2027-01-20'});
  assert.equal(b.decision,'ESCALAR');assert.equal(repo.tablas.cuentas_por_cobrar[0].vencimiento,'2027-01-28');
  await assert.rejects(()=>decidirEscalamiento(repo,{id_caso:b.caso.id,decision:'APROBAR',comentario:'ok',actor:'Agente de Finanzas'}),/agente/);
  const d=await decidirEscalamiento(repo,{id_caso:b.caso.id,decision:'APROBAR',comentario:'Cliente estratégico',actor:'Ana Jefa',hoy:'2027-01-20'});
  assert.equal(d.resultado.vencimiento_nuevo,'2027-02-02');assert.equal(repo.tablas.prorrogas.length,2);
});

test('Panel de cuentas por cobrar: factura abierta, mora, promesa, prórroga y cobro',async()=>{
  const {repo,h,cxc}=await conFactura();
  const {panelCobranza}=await import('../lib/finanzas-fase2.js');
  let p=await panelCobranza(repo,'2026-12-20');
  assert.equal(p.filas.length,1);assert.equal(p.filas[0].numero,'FAC-001');assert.equal(p.filas[0].cliente,'La Alameda');
  assert.equal(p.filas[0].estado,cxc.estado);assert.equal(p.filas[0].dias_mora,0);assert.equal(p.resumen.facturas_abiertas,1);assert.equal(p.resumen.vencido,0);
  p=await panelCobranza(repo,'2027-01-23'); // 10 días después del vencimiento (13/01/2027)
  assert.equal(p.filas[0].dias_mora,10);assert.equal(p.filas[0].estado,'VENCIDA');assert.equal(p.resumen.vencido,p.resumen.por_cobrar);
  await registrarPromesaPago(repo,{id_cxc:cxc.id,fecha:'2027-02-01',hoy:'2027-01-23'});
  p=await panelCobranza(repo,'2027-01-23');assert.equal(p.filas[0].promesa.fecha,'2027-02-01');
});

test('Panel de cuentas por cobrar: avisa el cobro que registró el cliente',async()=>{
  const {repo,h,cxc}=await conFactura();
  const {panelCobranza}=await import('../lib/finanzas-fase2.js');
  assert.equal((await panelCobranza(repo,'2027-01-01')).cobros.length,0);
  await recibirAbono(repo,{...h,monto:1000,referencia:'OP-1',fecha:'2026-12-20'});
  const p=await panelCobranza(repo,'2027-01-01');
  assert.equal(p.cobros.length,1);assert.equal(p.cobros[0].factura,'FAC-001');assert.equal(p.cobros[0].monto,1000);
  assert.equal(p.cobros[0].cliente,'La Alameda');assert.equal(p.cobros[0].cobrada,false);assert.equal(p.cobros[0].saldo,cxc.saldo-1000);
});
