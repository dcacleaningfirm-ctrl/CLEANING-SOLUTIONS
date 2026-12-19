(() => {
  const form = document.getElementById("lead"), token = document.getElementById("token");
  const button = document.getElementById("submit"), result = document.getElementById("result");
  const access = document.getElementById("access");
  // A fragment is not sent in HTTP URLs. No analytics, payment or manager scripts run here.
  const fragment = location.hash.slice(1);
  if (/^[a-f0-9]{48}$/.test(fragment)) {
    token.value = fragment;
    history.replaceState(null,"",location.pathname);
    access.hidden = true;
  }
  let requestId = crypto.randomUUID();
  let busy = false;
  const status = (message, kind) => { result.textContent=message; result.dataset.kind=kind; };
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (busy) return;
    busy=true; button.disabled=true; status("Sending…","");
    const data=Object.fromEntries(new FormData(form));
    data.permission=data.permission==="on"; data.requestId=requestId;
    try {
      const response=await fetch("/api/partner/erik",{method:"POST",headers:{"content-type":"application/json","authorization":"Bearer "+token.value.trim()},body:JSON.stringify(data),credentials:"omit"});
      const receipt=await response.json();
      if (!response.ok || receipt.ok!==true) {
        if (response.status===401) access.hidden=false;
        throw new Error(receipt.error || "Delivery could not be confirmed.");
      }
      const code=token.value;
      form.reset(); token.value=code; requestId=crypto.randomUUID();
      status("Lead received by DCA Pro. You can submit the next customer.","success");
    } catch(error) {
      status((error instanceof Error ? error.message : "Delivery could not be confirmed.")+" Your details remain on this form.","error");
    } finally { busy=false; button.disabled=false; }
  });
})();