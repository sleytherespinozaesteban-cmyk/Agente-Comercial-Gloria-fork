import test from 'node:test';
import assert from 'node:assert/strict';
import {enriquecerSolicitudes,reactivarSiRegulariza} from '../lib/jefaturas.js';

test('Panel: mora y SLA vencido',()=>{
  const [s]=enriquecerSolicitudes([{id_cliente:'A',estado:'PENDIENTE_JEFATURA',creado_en:'2026-12-01T00:00:00Z'}],
    {cuentas:[{id_cliente:'A',saldo:300,vencimiento:'2026-12-06'}],hoy:'2026-12-07',sla_horas:24,ahora:Date.parse('2026-12-03T00:00:00Z')});
  assert.equal(s.monto_vencido,300);assert.equal(s.sla_vencido,true);
});
test('Cobro: reactiva solo si no queda nada vencido',async()=>{
  let saldo=10,reactivado=0;
  const repo={cliente:async()=>({credito_suspendido:true}),cartera:async()=>[{id_cliente:'A',saldo,vencimiento:'2026-01-01'}],
    suspenderCredito:async()=>{reactivado++;},insertar:async()=>({})};
  assert.equal(await reactivarSiRegulariza(repo,'A','2026-12-07',{mora_critica_dias:60}),false);
  saldo=0;
  assert.equal(await reactivarSiRegulariza(repo,'A','2026-12-07',{mora_critica_dias:60}),true);
  assert.equal(reactivado,1);
});
