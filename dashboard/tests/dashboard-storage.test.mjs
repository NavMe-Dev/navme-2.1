import assert from 'node:assert/strict';
import {test} from 'node:test';
import {resolveDashboardStorage} from '../scripts/dashboard-storage.mjs';

const database={VITE_SUPABASE_URL:'https://database.example'};
const storage={VITE_STORAGE_SUPABASE_URL:'https://files.example',VITE_STORAGE_SUPABASE_ANON_KEY:'client-key'};
const published={...database,...storage,VITE_SUPABASE_ANON_KEY:'other-key',SERVICE_ROLE_KEY:'never-copy'};
test('matching NavMe development database uses only the published storage pair',()=>{
  assert.deepEqual(resolveDashboardStorage(database,published),storage);
});
test('other tenants and explicitly configured storage remain independent',()=>{
  assert.deepEqual(resolveDashboardStorage({VITE_SUPABASE_URL:'https://other.example'},published),{});
  assert.deepEqual(resolveDashboardStorage({...database,...storage},published),{});
});
test('partial storage credentials cannot be mixed with the database key',()=>{
  assert.throws(()=>resolveDashboardStorage({...database,VITE_STORAGE_SUPABASE_URL:'https://different.example'},published),/both/);
  assert.throws(()=>resolveDashboardStorage(database,database),/Missing/);
});
