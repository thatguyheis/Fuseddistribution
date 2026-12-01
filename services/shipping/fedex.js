// FedEx Basic Integrated Visibility: OAuth project credentials and Track by Tracking Numbers.
// https://developer.fedex.com/api/en-us/catalog/track/v1/docs.html
// Tokens are scoped to a Worker environment. No tracking responses or customer data are cached.
const tokenByEnvironment = new WeakMap();
const origins = {production:'https://apis.fedex.com', sandbox:'https://apis-sandbox.fedex.com'};

class CarrierError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
async function requestJSON(fetcher, url, options) {
  const response = await fetcher(url, {...options,redirect:'error'});
  if (!response.ok) {
    if (response.status===401 || response.status===403) throw new CarrierError(503,'FedEx could not authorize this shipping project.');
    if (response.status===429) throw new CarrierError(429,'FedEx is limiting requests. Try again later.');
    if (response.status===404) throw new CarrierError(404,'FedEx could not locate the requested record.');
    throw new CarrierError(502,'FedEx could not complete this lookup.');
  }
  return response.json();
}
async function bearer(env, origin, signal, fetcher) {
  const cached=tokenByEnvironment.get(env);
  if (cached && cached.origin===origin && cached.expires>Date.now()) return cached.token;
  const auth=await requestJSON(fetcher,origin+'/oauth/token',{
    method:'POST',signal,headers:{'Content-Type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams({grant_type:'client_credentials',client_id:env.FEDEX_CLIENT_ID,client_secret:env.FEDEX_CLIENT_SECRET})
  });
  if (typeof auth?.access_token!=='string' || !auth.access_token || /\s/.test(auth.access_token) || auth.access_token.length>8192) throw new CarrierError(502,'FedEx did not return a usable access token.');
  const ttl=Number(auth.expires_in);
  if (Number.isFinite(ttl) && ttl>60) tokenByEnvironment.set(env,{origin,token:auth.access_token,expires:Date.now()+(Math.min(ttl,3600)-60)*1000});
  return auth.access_token;
}
function label(value) {
  return typeof value==='string' ? value.replace(/[\x00-\x1f\x7f]/g,' ').trim().slice(0,160) : '';
}

export async function lookupFedEx(env, tracking, fetcher=fetch) {
  if (!env?.FEDEX_CLIENT_ID || !env.FEDEX_CLIENT_SECRET) throw new CarrierError(503,'FedEx tracking has not been connected.');
  if (typeof tracking!=='string' || !/^\d{6,22}$/.test(tracking)) throw new CarrierError(400,'Enter the numeric FedEx package tracking number.');
  const mode=env.FEDEX_ENV || 'production';
  if (!Object.hasOwn(origins,mode)) throw new CarrierError(503,'Check the FedEx environment setting.');
  const origin=origins[mode], controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),10000);
  try {
    const token=await bearer(env,origin,controller.signal,fetcher);
    const body=await requestJSON(fetcher,origin+'/track/v1/trackingnumbers',{
      method:'POST',signal:controller.signal,headers:{'Authorization':'Bearer '+token,'Content-Type':'application/json','X-locale':'en_US'},
      body:JSON.stringify({includeDetailedScans:true,trackingInfo:[{trackingNumberInfo:{trackingNumber:tracking}}]})
    });
    const groups=body?.output?.completeTrackResults;
    if (!Array.isArray(groups)) throw new CarrierError(502,'FedEx returned an unrecognized tracking response.');
    const matches=groups.filter(g=>g?.trackingNumber===tracking && Array.isArray(g.trackResults))
      .flatMap(g=>g.trackResults).filter(r=>r?.trackingNumberInfo?.trackingNumber===tracking && !r.error);
    if (!matches.length) throw new CarrierError(404,'No matching FedEx tracking details are available yet.');
    if (matches.length!==1) throw new CarrierError(409,'FedEx returned multiple shipments for this number. Confirm the shipment in your carrier account.');
    const result=matches[0];
    const status=label(result.latestStatusDetail?.description)||label(result.latestStatusDetail?.statusByLocale);
    if (!status) throw new CarrierError(502,'FedEx returned a matching shipment without a status.');
    const scans=Array.isArray(result.scanEvents) ? result.scanEvents : [];
    let latest=null, timestamp=-Infinity;
    for (const scan of scans) {
      if (typeof scan?.date!=='string' || !/(?:Z|[+-]\d{2}:?\d{2})$/.test(scan.date)) continue;
      const time=Date.parse(scan.date);
      if (time>timestamp) {latest=scan;timestamp=time;}
    }
    return {status,scanAt:latest ? new Date(timestamp).toISOString() : '',scanDescription:label(latest?.eventDescription)};
  } catch (err) {
    if (err instanceof CarrierError) {
      if (err.status===503) tokenByEnvironment.delete(env);
      throw err;
    }
    if (controller.signal.aborted) throw new CarrierError(504,'The FedEx lookup timed out. Try again.');
    throw new CarrierError(502,'FedEx tracking is temporarily unavailable.');
  } finally {
    clearTimeout(timer);
  }
}
