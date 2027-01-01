function endpoint(database, branch) {
  const url = new URL(database);
  if (url.protocol!=="https:" || url.port || url.username || url.password || url.pathname!=="/" || url.search || url.hash ||
      !/^[a-z0-9-]+(?:\.[a-z0-9-]+)?\.(?:firebaseio\.com|firebasedatabase\.app)$/.test(url.hostname)) {
    throw new Error("Enter the HTTPS Firebase Realtime Database URL.");
  }
  return new URL("/"+branch+".json",url);
}

async function request(url,options={}) {
  return fetch(url,{cache:"no-store",referrerPolicy:"no-referrer",signal:AbortSignal.timeout(12000),...options});
}

export function mergeRecords(local, incoming) {
  const records = new Map(local.map(record => [record.id,record]));
  for (const record of incoming) {
    const before = records.get(record.id);
    if (!before || record.updated > before.updated || (record.updated === before.updated && record.rev > before.rev)) {
      records.set(record.id,record);
    }
  }
  return [...records.values()];
}

export function createSync({encrypt,decrypt,branch="household-ledger-2027",syncKey="ledger-2027-sync",include=()=>true}) {
  if (!/^[a-z0-9-]+$/.test(branch)) throw new Error("Invalid sync path.");
  let session;
  let token;
  let expires=0;
  let generation=0;

  async function remember(value) {
    localStorage.setItem(syncKey,JSON.stringify(await encrypt(value)));
  }

  async function restore() {
    const raw=localStorage.getItem(syncKey);
    if (raw) {
      const value=await decrypt(JSON.parse(raw));
      endpoint(value.database,branch);
      if (typeof value.apiKey!=="string" || typeof value.refresh!=="string") throw new Error("Invalid sync configuration.");
      session=value;
    }
    return connected();
  }

  async function accept(database,apiKey,auth,profile) {
    const url=endpoint(database,branch);
    const probe=await request(url);
    if (![401,403].includes(probe.status)) throw new Error("The database must deny unauthenticated reads before connecting.");
    url.searchParams.set("auth",auth.idToken);
    const access=await request(url,{headers:{"X-Firebase-ETag":"true"}});
    if (!access.ok) throw new Error("This account does not have access to these shared changes.");
    if (access.status!==200 || !access.headers.get("etag")) throw new Error("The database did not return a revision.");
    const existing=await access.json();
    if (existing!==null) await decrypt(existing);
    const value={database,apiKey,refresh:auth.refreshToken,profile};
    await remember(value);
    generation++;
    session=value;
    token=auth.idToken;
    expires=Date.now()+Number(auth.expiresIn)*1000;
  }

  async function refreshIfNeeded(revision) {
    if (token && Date.now()+60000<expires) return token;
    const value=session;
    const response=await request("https://securetoken.googleapis.com/v1/token?key="+encodeURIComponent(value.apiKey),{
      method:"POST",body:new URLSearchParams({grant_type:"refresh_token",refresh_token:value.refresh})
    });
    if (revision!==generation) throw new Error("Sync connection changed.");
    if (!response.ok) {
      if (response.status===400 || response.status===401) throw new Error("Google sign-in expired. Disconnect and reconnect in Settings.");
      throw new Error("Google sign-in could not be refreshed ("+response.status+").");
    }
    const payload=await response.json();
    if (revision!==generation) throw new Error("Sync connection changed.");
    token=payload.id_token;
    expires=Date.now()+Number(payload.expires_in)*1000;
    if (value.refresh!==payload.refresh_token) {
      const next={...value,refresh:payload.refresh_token};
      const envelope=await encrypt(next);
      if (revision!==generation) throw new Error("Sync connection changed.");
      localStorage.setItem(syncKey,JSON.stringify(envelope));
      session=next;
    }
    return token;
  }

  async function exchange(records,validRecord) {
    const revision=generation;
    const url=endpoint(session.database,branch);
    url.searchParams.set("auth",await refreshIfNeeded(revision));
    for (let attempt=0;attempt<5;attempt++) {
      if (revision!==generation) throw new Error("Sync connection changed.");
      const response=await request(url,{headers:{"X-Firebase-ETag":"true"}});
      if (!response.ok) {
        if (response.status===401) token=null;
        throw new Error("The shared changes could not be read ("+response.status+").");
      }
      const etag=response.headers.get("etag");
      const envelope=await response.json();
      const remote=envelope===null?{v:1,records:[]}:await decrypt(envelope);
      if (remote?.v!==1 || !Array.isArray(remote.records) || !remote.records.every(validRecord)) throw new Error("Invalid shared changes.");
      const merged=mergeRecords(remote.records,records).filter(include);
      const changes=merged.length!==remote.records.length || merged.some((item,i)=>item!==remote.records[i]);
      if (!changes) return merged;
      if (!etag) throw new Error("The database did not return a revision.");
      const payload=await encrypt({v:1,records:merged});
      if (revision!==generation) throw new Error("Sync connection changed.");
      const written=await request(url,{
        method:"PUT",headers:{"Content-Type":"application/json","If-Match":etag},body:JSON.stringify(payload)
      });
      if (written.ok) return merged;
      if (written.status!==412) throw new Error("Firebase could not save the shared changes ("+written.status+").");
    }
    throw new Error("Sync is busy. Retrying shortly.");
  }

  function connected() { return Boolean(session); }
  function disconnect() {
    localStorage.removeItem(syncKey);
    generation++;
    session=null;
    token=null;
  }
  return {accept,restore,exchange,connected,disconnect,profile:()=>session?.profile};
}

export async function prepareGoogleSignIn(config, appName="household-ledger") {
  const base="https://www.gstatic.com/firebasejs/13.5.1/";
  const [{initializeApp},firebase]=await Promise.all([
    import(base+"firebase-app.js"),import(base+"firebase-auth.js")
  ]);
  const app=initializeApp(config,appName);
  const auth=firebase.initializeAuth(app,{
    persistence:firebase.inMemoryPersistence,popupRedirectResolver:firebase.browserPopupRedirectResolver
  });
  const provider=new firebase.GoogleAuthProvider();
  provider.setCustomParameters({prompt:"select_account"});
  return async () => {
    const {user}=await firebase.signInWithPopup(auth,provider);
    try {
      const token=await user.getIdTokenResult();
      return {email:user.email,idToken:token.token,refreshToken:user.refreshToken,
        expiresIn:(Date.parse(token.expirationTime)-Date.now())/1000};
    } finally {
      await firebase.signOut(auth);
    }
  };
}
