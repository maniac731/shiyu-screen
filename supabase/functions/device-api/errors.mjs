// Only an explicit permission denial may revoke a device session.
export function deviceRpcStatus(code, limitStatus=413) {
 if(code==='42501')return 403;
 if(code==='P0002')return 404;
 if(code==='54000')return limitStatus;
 if(code==='22023')return 400;
 return 503;
}
