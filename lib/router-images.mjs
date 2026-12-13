import {fail} from './store.mjs';
export function imageReferenceLimit(connection){
 const n=JSON.parse(connection.catalog||'{}').max_image_references;
 return Number.isInteger(n)&&n>=0?n:connection.protocol==='routerai-images'?10:Infinity;
}
export function routerImageRequest(connection,payload,prompt,content){
 const options=payload.operation_settings?.request_options||{};
 const extra={};for(const key of ['seed','output_format'])if(options[key]!==undefined)extra[key]=options[key];
 const refs=content.filter(c=>c.type==='image_url');
 if(refs.length>imageReferenceLimit(connection))throw fail('Эта модель допускает до '+imageReferenceLimit(connection)+' референсов. Уменьшите число персонажей или видов.');
 return {...extra,model:connection.model,prompt,n:1,aspect_ratio:payload.ratio,resolution:payload.image_size||'1K',...(refs.length?{input_references:refs}:{})};
}
export function routerImageBytes(response){
 const summary={response_keys:Object.keys(response).slice(0,30),data_count:Array.isArray(response.data)?response.data.length:0,first_image_keys:response.data?.[0]&&typeof response.data[0]==='object'?Object.keys(response.data[0]).slice(0,20):[],provider_error:String(response.error?.message||response.error_message||response.message||''),error_code:String(response.error?.code||''),finish_reason:String(response.finish_reason||'')};
 if(response.error)throw Object.assign(new Error('Провайдер отклонил запрос'+(summary.provider_error?' · '+summary.provider_error:'')),{imageResponseSummary:summary});
 if(!Array.isArray(response.data)||response.data.length!==1||typeof response.data[0]?.b64_json!=='string')throw Object.assign(new Error('Сервис Images не вернул одно изображение в base64. Нужна сверка результата без повторной оплаты.'+(summary.provider_error?' · '+summary.provider_error:'')),{imageResponseSummary:summary});
 const value=response.data[0].b64_json;
 if(!value.length||value.length%4===1||!/^[A-Za-z0-9+/]*={0,2}$/.test(value))throw Object.assign(new Error('Сервис Images вернул некорректное изображение в base64'),{imageResponseSummary:summary});
 return Buffer.from(value,'base64');
}
