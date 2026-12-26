// The deployment's immutable running build ID. Increment with version.json on every release.
export const BUILD='0.1.1-g1.rc1';
const validBuild=value=>typeof value==='string'&&value.length<=64&&/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(value);
export async function checkHostedBuild({fetcher=globalThis.fetch,base=import.meta.url,current=BUILD,now=Date.now(),timeoutMs=8000}={}){
 const endpoint=new URL('./version.json',base);
 endpoint.searchParams.set('check',String(now));
 const controller=new AbortController();
 const timeout=setTimeout(()=>controller.abort(),timeoutMs);
 try{
  const response=await fetcher(endpoint.href,{method:'GET',mode:'same-origin',credentials:'omit',cache:'no-store',redirect:'error',signal:controller.signal});
  if(!response.ok)throw Error('Version file unavailable (HTTP '+response.status+').');
  const data=await response.json();
  if(!validBuild(data?.version))throw Error('The published version could not be verified.');
  return {status:data.version===current?'current':'different',version:data.version};
 }finally{clearTimeout(timeout);}
}
export function updatePageURL(pageURL,version,now=Date.now()){
 if(!validBuild(version))throw Error('Invalid build version');
 const url=new URL(pageURL);
 // A fresh document request. URL path and origin are never supplied by version.json.
 url.searchParams.set('build',version);
 url.searchParams.set('refresh',String(now));
 return url.href;
}
