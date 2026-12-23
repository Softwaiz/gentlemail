import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createFromReadableStream, encodeReply } from 'react-server-dom-webpack/client.edge';
import { BASE, q, sha256, startWorker } from './harness.mjs';
import { parseCsv, csvRecord, CSV_EXPORT_MARKER, CSV_EXPORT_VERSION, deduplicateRows } from '../src/lib/lists/csv.ts';

let mf, db, request;
const ADMIN = 'csv-admin', CAMPAIGNER = 'csv-campaigner', MEMBER = 'csv-member';
before(async () => {
  const t = Date.now();
  ({ mf, db, request } = await startWorker([
    ...[[ADMIN, 'admin', 0], [CAMPAIGNER, 'member', 1], [MEMBER, 'member', 0]].flatMap(([id, role, right]) => [
      `INSERT INTO users (id,email,name,password_hash,role,can_campaign,created_at) VALUES ('${id}','${id}@example.test','CSV','x','${role}',${right},${t});`,
      `INSERT INTO sessions (id,user_id,expires_at,created_at) VALUES (${q(sha256(id))},'${id}',${t + 3600e3},${t});`,
    ]),
    `INSERT INTO lists (id,name,created_at,updated_at) VALUES ('csv','CSV test',${t},${t});`,
    `INSERT INTO list_fields (list_id,key,label,type,position) VALUES ('csv','seats','Seats','number',0);`,
    `INSERT INTO list_fields (list_id,key,label,type,position) VALUES ('csv','company','Company','text',1);`,
    `INSERT INTO webhooks (id,name,url,secret,events,active,created_at) VALUES ('csv-hook','CSV','https://hooks.test/csv','secret','subscriber.subscribed',1,${t});`,
  ].join('\n'), { outbound: () => new Response('ok') }));
});
after(() => mf?.dispose());
async function call(name, args, session = CAMPAIGNER, path = '/lists') {
  const multipart = new Response(await encodeReply(args));
  const res = await request(`${path}?__rsc&__rsc_action_id=${encodeURIComponent(`/src/app/actions/list-csv.ts#${name}`)}`, {
    method: 'POST', headers: { ...(session && { Cookie: `kb_session=${session}` }), Origin: BASE, 'Content-Type': multipart.headers.get('content-type'), 'x-rsc-data-only': 'true' }, body: await multipart.arrayBuffer(),
  });
  if (res.status !== 200) return { status: res.status };
  const payload = await createFromReadableStream(res.body, { serverConsumerManifest: { moduleMap: {}, serverModuleMap: {}, moduleLoading: null } });
  return payload.actionResult?.__rw_action_response ?? payload.actionResult;
}
const row = (email, ...rest) => [{ row: 2, values: [email, ...rest] }];
const get = (email) => db.prepare('SELECT s.*,lm.status,lm.source FROM subscribers s JOIN list_members lm ON lm.subscriber_id=s.id WHERE lm.list_id=\'csv\' AND s.email=?').bind(email).first();
const imports = (rows, mapping = ['email']) => call('importCsv', ['csv', rows, mapping, true]);

test('CSV handles BOM, semicolons, quoted separators, multiline values, escaped quotes and physical row numbers', () => {
  const csv = parseCsv('\uFEFFemail;name\r\n\r\na@example.test;"A; B\n""C"""\r\nb@example.test;Bee', ';');
  assert.deepEqual(csv.headers, ['email','name']);
  assert.deepEqual(csv.rows, [{row:3,values:['a@example.test','A; B\n"C"']},{row:5,values:['b@example.test','Bee']}]);
  assert.throws(() => parseCsv('email,name\na@test.test,"unclosed', ','));
  assert.throws(() => parseCsv('email,name\na@test.test', ','));
  assert.throws(() => parseCsv('email\n' + 'a@test.test\n'.repeat(10001), ','));
  assert.throws(() => parseCsv('email\n' + 'x'.repeat(5*1024*1024), ','));
  assert.throws(() => parseCsv('email\n', ','));
  assert.equal(parseCsv('email\n' + 'a@test.test\n'.repeat(10000), ',').rows.length, 10000);
  assert.equal(parseCsv('email,name\na@test.test,' + 'x'.repeat(70000), ',').rows[0].values[1].length, 70000);
  assert.equal(csvRecord([-12]), '"-12"\r\n');
  const rows = [{ row:2,values:['A@EXAMPLE.TEST'] }, { row:3,values:['a@example.test'] }, { row:4,values:['bad'] }];
  assert.deepEqual(deduplicateRows(rows,['email'],r=>r.row !== 4), rows.slice(1));
  assert.equal(csvRecord(['=1+1','  @SUM(1)', 'a,"b"\nc']), '"\'=1+1","\'  @SUM(1)","a,""b""\nc"\r\n');
});

test('preview, import and export require access even when a server function is posted to another page', async () => {
  for (const session of [null, MEMBER]) {
    for (const name of ['previewCsv','importCsv']) {
      const r = await call(name, ['csv', row('private@example.test'), ['email'], true], session, '/lists');
      assert.equal(r.status, session ? 403 : 303);
    }
    const res = await request('/lists/csv/export.csv', { headers: session ? {Cookie:`kb_session=${session}`} : {} });
    assert.equal(res.status, session ? 403 : 303);
  }
  assert.equal(await get('private@example.test'), null);
  // A permitted page cannot be used to bypass the function's guard.
  assert.equal((await call('importCsv', ['csv', row('private@example.test'), ['email'], true], MEMBER, '/account/security')).status, 403);
  for (const session of [ADMIN,CAMPAIGNER]) {
    const res = await request('/lists/csv/export.csv', {headers:{Cookie:`kb_session=${session}`}});
    assert.equal(res.status,200); await res.text();
  }
});

test('preview writes nothing, validates mapping and fields; consent is required', async () => {
  assert.equal((await call('previewCsv',['csv', row('new@example.test','12','fr'),['email','field:seats','language']])).data[0].outcome,'added');
  assert.equal(await get('new@example.test'), null);
  assert.equal((await call('importCsv',['csv',row('new@example.test'),['email'],false])).ok,false);
  for (const mapping of [null,[],['first_name'],['email','email'],['email','unknown']]) {
    assert.equal((await call('previewCsv',['csv',row('a@example.test','x'),mapping])).ok,false);
  }
  assert.equal((await call('previewCsv',['missing',row('a@example.test'),['email']])).ok,false);
  assert.equal((await call('previewCsv',['csv',Array.from({length:101},(_,i)=>({row:i+2,values:[`${i}@example.test`]})),['email']])).ok,false);
  assert.equal((await call('previewCsv',['csv',row('a@example.test','twelve'),['email','field:seats']])).data[0].outcome,'invalid_field');
  assert.equal((await call('previewCsv',['csv',row('a@example.test','de'),['email','language']])).data[0].outcome,'invalid_language');
  assert.equal((await call('previewCsv',['csv',row('invalid'),['email']])).data[0].outcome,'invalid_email');
});

test('imports subscribe, update only mapped fields, clear mapped blanks and preserve opted-out states', async () => {
  const mapping=['email','first_name','field:seats','language'];
  assert.equal((await imports(row('new@example.test','Ada','12','fr'),mapping)).data[0].outcome,'added');
  let m=await get('new@example.test'); assert.equal(m.source,'import'); assert.equal(m.language,'fr'); assert.equal(m.status,'subscribed');
  assert.deepEqual(JSON.parse(m.fields),{seats:12});
  assert.equal((await imports(row('new@example.test','Grace'),['email','first_name'])).data[0].outcome,'updated');
  m=await get('new@example.test'); assert.equal(m.first_name,'Grace'); assert.equal(m.language,'fr'); assert.equal(JSON.parse(m.fields).seats,12);
  await imports(row('new@example.test',''),['email','field:seats']); assert.deepEqual(JSON.parse((await get('new@example.test')).fields),{});
  for (const status of ['unsubscribed','bounced']) {
    await db.prepare('UPDATE list_members SET status=? WHERE subscriber_id=?').bind(status,m.id).run();
    assert.equal((await imports(row('new@example.test',status),['email','first_name'])).data[0].outcome,'left');
    const after=await get('new@example.test'); assert.equal(after.status,status); assert.equal(after.first_name,status);
  }
});

test('status and erasure are rechecked after preview; erasure markers stay intact',async()=>{
  await imports(row('race@example.test'));
  const m=await get('race@example.test');
  assert.equal((await call('previewCsv',['csv',row('race@example.test'),['email']])).data[0].outcome,'updated');
  await db.prepare("UPDATE list_members SET status='unsubscribed' WHERE subscriber_id=?").bind(m.id).run();
  assert.equal((await imports(row('race@example.test'))).data[0].outcome,'left');
  await db.batch([
    db.prepare('INSERT INTO erased_subscribers (email_hash,erased_at) VALUES (?,?)').bind(sha256('erased:race@example.test'),Date.now()),
    db.prepare('DELETE FROM subscribers WHERE id=?').bind(m.id),
  ]);
  assert.equal((await imports(row('race@example.test'))).data[0].outcome,'erased');
  assert.equal(await get('race@example.test'),null);
  assert.ok(await db.prepare('SELECT 1 FROM erased_subscribers WHERE email_hash=?').bind(sha256('erased:race@example.test')).first());
});

test('100-person batches cross D1 bind limits, retries do not duplicate subscribers or subscribed events; export reads beyond one page',async()=>{
  const rows=Array.from({length:100},(_,i)=>({row:i+2,values:[`batch${String(i).padStart(3,'0')}@example.test`]}));
  const result=await imports(rows); assert.equal(result.ok,true); assert.equal(result.data.filter(r=>r.outcome==='added').length,100);
  await new Promise(resolve=>setTimeout(resolve,50));
  const count=async()=> (await db.prepare("SELECT COUNT(*) n FROM webhook_deliveries WHERE webhook_id='csv-hook'").first()).n;
  const before=await count();
  assert.equal((await imports(rows)).data.every(r=>r.outcome==='updated'),true);
  await new Promise(resolve=>setTimeout(resolve,50)); assert.equal(await count(),before); assert.ok(before >= 100, 'subscription events were recorded');
  await imports(row('export@example.test','=SUM(1)','Acme, "Inc"\nParis'),['email','first_name','field:company']);
  const res=await request('/lists/csv/export.csv',{headers:{Cookie:`kb_session=${CAMPAIGNER}`}});
  assert.equal(res.status,200); assert.match(res.headers.get('cache-control'),/no-store/); assert.match(res.headers.get('content-disposition'),/attachment/);
  const parsed=parseCsv(await res.text(),',');
  assert.equal(parsed.rows.filter(r=>r.values[0].startsWith('batch')).length,100);
  const exported=parsed.rows.find(r=>r.values[0]==='export@example.test');
  assert.equal(exported.values[1],"=SUM(1)"); assert.equal(exported.values[5],'Acme, "Inc" Paris');
  assert.ok(parsed.rows.some(r=>r.values.includes('bounced')));
});


test("an export holds this list's people only, with their status on it", async () => {
  const t = Date.now();
  await db.batch([
    db.prepare("INSERT INTO lists (id,name,created_at,updated_at) VALUES ('other','Other list',?,?)").bind(t, t),
    ...['both', 'elsewhere'].map((id) => db.prepare("INSERT INTO subscribers (id,email,created_at,updated_at) VALUES (?,?,?,?)").bind(id, `${id}@example.test`, t, t)),
    ...[['csv', 'both', 'subscribed'], ['other', 'both', 'unsubscribed'], ['other', 'elsewhere', 'subscribed']].map(([list, id, status]) =>
      db.prepare("INSERT INTO list_members (list_id,subscriber_id,status,source,created_at,updated_at) VALUES (?,?,?,'manual',?,?)").bind(list, id, status, t, t)),
  ]);
  const people = async (list) => {
    const csv = parseCsv(await (await request(`/lists/${list}/export.csv`, { headers: { Cookie: `kb_session=${CAMPAIGNER}` } })).text(), ',');
    return csv.rows.map((r) => [r.values[0], r.values[csv.headers.indexOf('status')]]).filter(([email]) => /^(both|elsewhere)@/.test(email));
  };
  assert.deepEqual(await people('csv'), [['both@example.test', 'subscribed']]);
  assert.deepEqual(await people('other'), [['both@example.test', 'unsubscribed'], ['elsewhere@example.test', 'subscribed']]);
  await db.batch([db.prepare("DELETE FROM lists WHERE id = 'other'"), db.prepare("DELETE FROM subscribers WHERE id IN ('both','elsewhere')")]);
});

test('GentleMail exports round-trip formula-like text and apostrophes without changing shared subscriber data', async () => {
  const names = ['+33 6 12 34', '=SUM(1)', '-a value', '@someone', "'a name", "'+33", "''two quotes"];
  for (const [i, name] of names.entries()) await imports(row(`roundtrip${i}@example.test`, name, name), ['email','first_name','field:company']);
  const before = await db.prepare("SELECT email,first_name,fields FROM subscribers WHERE email LIKE 'roundtrip%' ORDER BY email").all();
  const response = await request('/lists/csv/export.csv', { headers: {Cookie:`kb_session=${CAMPAIGNER}`} });
  const raw = await response.text();
  assert.ok(raw.includes(CSV_EXPORT_MARKER));
  assert.ok(raw.includes("'+33 6 12 34"), 'raw CSV remains formula-safe');
  const parsed = parseCsv(raw, ',');
  assert.ok(!parsed.headers.includes(CSV_EXPORT_MARKER), 'export encoding metadata is not a subscriber column');
  const mapped = parsed.rows.filter(r => r.values[0].startsWith('roundtrip')).map(r => ({ row: r.row, values: [r.values[0],r.values[1],r.values[5]] }));
  assert.equal((await imports(mapped, ['email','first_name','field:company'])).ok, true);
  assert.deepEqual((await db.prepare("SELECT email,first_name,fields FROM subscribers WHERE email LIKE 'roundtrip%' ORDER BY email").all()).results, before.results);
  assert.equal(parseCsv("email,name\na@example.test,'+33", ',').rows[0].values[1], "'+33", 'ordinary third-party uploads retain apostrophes');
  const encoded = '\uFEFF'+csvRecord(['email','name',CSV_EXPORT_MARKER])+csvRecord(['a@example.test',"'original",CSV_EXPORT_VERSION]);
  assert.equal(parseCsv(encoded, ',').rows[0].values[1], "'original");
});

test('CSV accepts supported language variants and reports invalid email before invalid fields', async () => {
  for (const [input, expected] of [['EN','en'],['Fr','fr'],['en-US','en'],['fr_CA','fr']]) {
    const email=`language-${input.toLowerCase().replace('_','-')}@example.test`;
    assert.equal((await imports(row(email,input),['email','language'])).data[0].outcome, 'added');
    assert.equal((await get(email)).language, expected);
  }
  const preview = await call('previewCsv',['csv',row('bad email','not-a-number'),['email','field:seats']]);
  assert.equal(preview.data[0].outcome, 'invalid_email');
});

test('a removed custom field returns current mapping choices before a batch can write', async () => {
  await db.prepare("INSERT INTO list_fields (list_id,key,label,type,position) VALUES ('csv','temporary','Temporary','text',2)").run();
  assert.equal((await call('previewCsv',['csv',row('removed-field@example.test','value'),['email','field:temporary']])).ok,true);
  await db.prepare("DELETE FROM list_fields WHERE list_id='csv' AND key='temporary'").run();
  const result=await imports(row('removed-field@example.test','value'),['email','field:temporary']);
  assert.equal(result.ok,false); assert.equal(result.code,'mapping_changed');
  assert.ok(result.fields.every(f=>f.key!=='temporary'));
  assert.equal(await get('removed-field@example.test'),null);
  assert.equal((await imports(row('removed-field@example.test','value'),['email',''])).ok,true);
});

test('rows added to an export in a spreadsheet import as typed; errors name the row', () => {
  const exported = `email,first_name,${CSV_EXPORT_MARKER}\na@test.test,'=1,${CSV_EXPORT_VERSION}\nb@test.test,'Brien,\n`;
  const csv = parseCsv(exported, ',');
  assert.deepEqual(csv.rows.map((r) => r.values), [['a@test.test', '=1'], ['b@test.test', "'Brien"]]);
  const kind = (text) => { try { parseCsv(text, ','); } catch (e) { return [e.kind, e.row]; } };
  assert.deepEqual(kind(`email,${CSV_EXPORT_MARKER}\na@test.test,other\n`), ['version', 2]);
  assert.deepEqual(kind('email,name\na@test.test,x\nb@test.test\n'), ['columns', 3]);
  assert.deepEqual(kind('email,name\na@test.test,5" screen\n'), ['syntax', 2]);
  // A quoted cell after a space is fine.
  assert.deepEqual(parseCsv('email, name\na@test.test, "Doe, J" \n', ',').rows[0].values, ['a@test.test', 'Doe, J']);
});
