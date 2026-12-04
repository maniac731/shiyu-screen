import {admin,body,hash,randomToken,reply,origin,token,uuid} from '../_shared/devices.ts';
import {deviceRpcStatus} from './errors.mjs';
Deno.serve(async req=>{
 if(req.method==='OPTIONS')return reply({});
 try {
  const b=await body(req); const id=req.headers.get('x-device-id')??'', secret=req.headers.get('x-device-secret')??'';
  if(!uuid(id)||!token(secret)||!['enroll','pairing','status','manifest','album','photo_url','inventory','menu','menu_detail'].includes(b.action))return reply({error:'invalid request'},400);
  const client=admin();
  if(b.action==='menu'||b.action==='menu_detail'){
   if(b.action==='menu_detail'&&!uuid(b.recipe_id??''))return reply({error:'invalid recipe'},400);
   const known=typeof b.known_revision==='string'&&/^[0-9a-f]{64}$/.test(b.known_revision)?b.known_revision:'';
   const {data,error}=await client.rpc('device_menu',{p_device:id,p_hash:await hash(secret),p_known:known,p_recipe:b.action==='menu_detail'?b.recipe_id:null});
   if(error)return reply({error:'menu unavailable'},deviceRpcStatus(error.code));
   if(new TextEncoder().encode(JSON.stringify(data)).length>=(b.action==='menu_detail'?24576:131072))return reply({error:'menu too large'},413);
   return reply(data);
  }
  if(b.action==='inventory'){
   const known=typeof b.known_revision==='string'&&/^[0-9a-f]{64}$/.test(b.known_revision)?b.known_revision:'';
   const {data,error}=await client.rpc('device_inventory',{p_device:id,p_hash:await hash(secret),p_known:known});
   if(error)return reply({error:'inventory unavailable'},deviceRpcStatus(error.code));
   if(new TextEncoder().encode(JSON.stringify(data)).length>65536)return reply({error:'inventory too large'},413);
   return reply(data);
  }
  if(b.action==='album'||b.action==='photo_url'){
   if(b.action==='photo_url'&&!uuid(b.photo_id??''))return reply({error:'invalid photo'},400);
   const {data,error}=await client.rpc('device_album',{p_device:id,p_hash:await hash(secret),p_photo:b.action==='photo_url'?b.photo_id:null});
   if(error)return reply({error:'device or photo unavailable'},deviceRpcStatus(error.code));
   if(b.action==='album')return reply(data);
   const {data:signed,error:signError}=await client.storage.from('kitchen-photos').createSignedUrl(data.object_path,120);
   if(signError||!signed)return reply({error:'photo unavailable'},503);
   return reply({id:data.id,download_url:signed.signedUrl});
  }
  const claim=b.action==='pairing'?randomToken():null;
  const {data,error}=await client.rpc('device_control',{p_action:b.action,p_device:id,p_hash:await hash(secret),p_claim:claim?await hash(claim):null});
  if(error)return reply({error:error.code==='54000'?'retry later':'device unavailable'},deviceRpcStatus(error.code,429));
  if(claim)return reply({...data,claim_token:claim,bind_url:`${origin}/#device-bind=${claim}`});
  if(b.action==='manifest'&&data.state==='photo'){
   if(data.photo.id===b.known_photo_id)return reply({state:'unchanged'});
   const {data:signed,error:signError}=await client.storage.from('kitchen-photos').createSignedUrl(data.photo.object_path,120);
   if(signError||!signed)return reply({error:'photo unavailable'},503);
   return reply({state:'photo',photo:{id:data.photo.id,download_url:signed.signedUrl,expires_at:new Date(Date.now()+120000).toISOString(),max_bytes:1048576,width:1024,height:600}});
  }
  return reply(data);
 }catch{return reply({error:'invalid request'},400);}
});
