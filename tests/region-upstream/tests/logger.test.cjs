'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { createLogger, debugEnabled } = require('../lib/logger')
const capture = (debug=false) => {
  const output=[]
  const log=createLogger({debug,sink:{info:x=>output.push(['info',x]),warn:x=>output.push(['warn',x])}})
  return {log,output}
}
const prefix='[DMM Region Redirect] '
test('RC1 normal output retains lifecycle, recovery and important failures',()=>{
  const {log,output}=capture()
  for(const code of ['SERVICE_ENABLED','WEBVIEW_BOUND','GAME_RECOVERY_STARTED','FALLBACK_RECOVERY_STARTED','RETRY_LIMIT_REACHED','RECOVERY_LOAD_FAILED','SERVICE_DISABLED'])log(code)
  assert.deepEqual(output,[['info',prefix+'SERVICE_ENABLED'],['info',prefix+'WEBVIEW_BOUND'],['info',prefix+'GAME_RECOVERY_STARTED'],['info',prefix+'FALLBACK_RECOVERY_STARTED'],['info',prefix+'RETRY_LIMIT_REACHED'],['warn',prefix+'RECOVERY_LOAD_FAILED'],['info',prefix+'SERVICE_DISABLED']])
})
test('RC1 startup tracing and relationship codes are quiet by default',()=>{
  const {log,output}=capture()
  for(const code of ['STARTUP_ELIGIBLE','STARTUP_TRACE_REDIRECT_OPAQUE_LOGIN','STARTUP_LOGIN_SAME_GAME','STARTUP_DESTINATION_RETAINED','STARTUP_DESTINATION_RECOVERED','STARTUP_CONTEXT_UNVERIFIED','WEBVIEW_ATTACHED'])log(code)
  assert.deepEqual(output,[])
})
test('RC1 debug output preserves bounded service trace codes',()=>{
  const {log,output}=capture(true)
  const codes=['STARTUP_ELIGIBLE','STARTUP_TRACE_BIND_UNVERIFIED_URL','STARTUP_TRACE_IN_PAGE_HOMEPAGE_VARIANT','STARTUP_TRACE_REDIRECT_OPAQUE_LOGIN','STARTUP_LOGIN_MATCH','STARTUP_DESTINATION_RETAINED','STARTUP_TRACE_REDIRECT_SAME_GAME_ROUTE','STARTUP_GAME_SAME_GAME','STARTUP_TRACE_READY_REGION_DENIAL','STARTUP_DESTINATION_RECOVERED','GAME_RECOVERY_STARTED']
  codes.forEach(log);assert.deepEqual(output,codes.map(x=>['info',prefix+x]))
})
test('RC1 rejects arbitrary URL, error and unrecognized event values even in debug',()=>{
  const {log,output}=capture(true)
  for(const code of ['https://example.test/?secret=1','STARTUP_TRACE_START_SECRET','STARTUP_LOGIN_SECRET','UNKNOWN_EVENT','STARTUP_TRACE_READY_HOMEPAGE\nsecret',new Error('private'),null,{},''])log(code)
  assert.deepEqual(output,[])
})
test('RC1 logging failure does not propagate',()=>{
  const log=createLogger({debug:true,sink:{info(){throw Error('sink unavailable')},warn(){throw Error('sink unavailable')}}})
  assert.doesNotThrow(()=>{log('SERVICE_ENABLED');log('SERVICE_INIT_FAILED');log('STARTUP_TRACE_BIND_HOMEPAGE')})
})
test('RC1 debug opt-in requires exact environment value 1',()=>{
  assert.equal(debugEnabled({POI_DMM_REGION_REDIRECT_DEBUG:'1'}),true)
  for(const env of [undefined,null,{}, {POI_DMM_REGION_REDIRECT_DEBUG:'true'},{POI_DMM_REGION_REDIRECT_DEBUG:1}])assert.equal(debugEnabled(env),false)
})

test('RC4 retired endpoint diagnostics and auth bridge codes are not emitted',()=>{
  const {log,output}=capture(true)
  for(const code of ['STARTUP_AUTH_BRIDGE','STARTUP_AUTH_RETURN_MATCH','STARTUP_AUTH_RETURN_UNVERIFIED','OPAQUE_ROUTE_PASSWORD_VARIANT','BUILD_1_1_1_RC3'])log(code)
  assert.deepEqual(output,[])
})
