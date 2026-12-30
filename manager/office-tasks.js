(function () {
  "use strict";
  var active = false, generation = 0, badgeSession = 0, controller = null, onAuthLost = null;
  var filter = "open", assignee = "", page = 1, focusedTask = null, navigation = [];
  var statuses = [["pending","Pending"],["in_progress","In progress"],["waiting","Waiting"],["completed","Completed"]];
  var priorities = [["urgent","Urgent"],["high","High"],["normal","Normal"],["low","Low"]];
  function el(tag, text, cls) { var n=document.createElement(tag); if(text!=null)n.textContent=text; if(cls)n.className=cls; return n; }
  function host(){return document.getElementById("view-office-tasks");}
  function btn(text,primary){var b=el("button",text,"btn "+(primary?"btn-primary":"btn-ghost")+" btn-sm"); b.type="button";return b;}
  function choose(opts, selected){var s=el("select");opts.forEach(function(o){var x=el("option",o[1]);x.value=String(o[0]);s.append(x);});s.value=String(selected);return s;}
  function field(label,input){var l=el("label",null,"field");l.append(el("span",label),input);return l;}
  function input(type,value,max){var x=el(type==="textarea"?"textarea":"input");if(type!=="textarea")x.type=type;else x.rows=3;x.value=value||"";if(max)x.maxLength=max;return x;}
  function label(opts,value){var t=opts.find(function(o){return o[0]===value;});return t?t[1]:value;}
  function statusBox(text,error){var n=el("p",text,error?"office-error":"muted");n.setAttribute("role",error?"alert":"status");return n;}
  function clear(){active=false;generation++;if(controller)controller.abort();controller=null;onAuthLost=null;host().replaceChildren();filter="open";assignee="";page=1;focusedTask=null;navigation=[];}
  function setBadge(summary){var b=document.querySelector('[data-view="office-tasks"]');if(b){var n=Number(summary&&summary.overdue)||0;b.textContent=n?"Office Tasks ("+n+" overdue)":"Office Tasks";}}
  function signOut(){clear();badgeSession++;setBadge(null);}
  async function refreshBadge(){var own=badgeSession;try{var r=await fetch("/api/office-tasks?summary=1",{credentials:"same-origin",cache:"no-store"});if(r.ok){var summary=await r.json();if(badgeSession===own)setBadge(summary);}}catch{}}
  async function api(path,method,data,signal){var r=await fetch("/api/office-tasks"+path,{method:method||"GET",credentials:"same-origin",cache:"no-store",signal:signal,headers:data?{"Content-Type":"application/json"}:undefined,body:data?JSON.stringify(data):undefined});var d=await r.json();if(!r.ok){var e=new Error(d.error||"Unable to save task.");e.status=r.status;throw e;}return d;}
  function report(error,target,own){if(!active||own!==generation)return;if(error.status===401&&onAuthLost){var done=onAuthLost;signOut();done();return;}target.replaceChildren(statusBox(error.message||"Office Tasks unavailable.",true));if(target===host()&&focusedTask){var back=btn("Back to all Office Tasks");back.addEventListener("click",function(){focusedTask=null;page=1;load();});target.append(back);}}
  function assignmentOptions(staff,current){return staff.filter(function(a){return a.eligible||a.id===current;}).map(function(a){return [a.id,a.name+(a.eligible?"":" (inactive)")];});}
  function taskTarget(id){return "/manager/?view=office-tasks&task="+encodeURIComponent(String(id));}
  function internalTarget(view,id){return "/manager/?view="+encodeURIComponent(view)+(id?(view==="jobs"?"&job=":"&lead=")+id:"");}
  // Links remain in the authenticated task's existing details field, avoiding a migration.
  // Only explicit owner-entered Work link lines are clickable; ordinary notes remain text.
  function safeExternal(raw){
    if(typeof raw!=="string"||raw.length>1000||/\s|[\x00-\x1f\x7f]/.test(raw))return null;
    try{var u=new URL(raw);if(u.protocol!=="https:"||u.username||u.password||!u.hostname||u.port&&u.port!=="443")return null;
      // Never store or launch signed downloads, login/reset URLs, or URLs with credentials.
      if(/(?:reset|recover|verify|activate|invite|magic[-_]?link|checkout|payment[-_]?link|authorize|oauth|authenticator|sign[-_]?in|login[-_]?actions)(?:[\W_]|$)/i.test(decodeURIComponent(u.pathname))||Array.from(u.searchParams.keys()).some(function(k){return /token|secret|signature|auth|password|credential|session|code|key|pin|otp/i.test(k);})||u.hash&&/token|secret|signature|password|session|otp|reset|code=/i.test(decodeURIComponent(u.hash)))return null;
      return u.href;
    }catch{return null;}
  }
  function splitWorkDetails(raw){var lines=String(raw||"").split(/\r?\n/),links=[],details=[];lines.forEach(function(line){var m=/^Work link:\s*(.+)$/i.exec(line);var url=m&&safeExternal(m[1].trim());if(url&&links.length<5&&links.indexOf(url)<0)links.push(url);else details.push(line);});return {details:details.join("\n").trim(),links:links};}
  function taskWorkTargets(row){
    var title=String(row.title||""),text=title+" "+String(row.details||"");
    var refs=Array.from(new Set(Array.from(text.matchAll(/\b(job|lead)\s*#\s*([1-9]\d*)\b/gi)).map(function(m){return m[1].toLowerCase()+":"+m[2];})));
    if(refs.length)return refs.slice(0,5).map(function(ref){var bits=ref.split(":");return {view:bits[0]==="job"?"jobs":"leads",id:Number(bits[1]),label:"Open "+bits[0]+" #"+bits[1]};});
    // Fallbacks lead to existing queues, not an invented entity or public link.
    if(/\b(?:invoice|collections|payment|deposit|billing|cash|pricing|price.guide)\b/i.test(title))return [{view:"invoices",label:"Open invoices"}];
    if(/\b(?:work order|vendor|commercial|property|apartments?|portal|housing|turnovers?|facility|insurance|onboarding|bid|walkthrough)\b/i.test(title)||/^(?:D01|D1[0-9]|D2[0-8]|A[1-7]|B0[1-5])$/.test(String(row.sourceKey||"").split(":").pop()))return [{view:"commercial",label:"Open commercial accounts"}];
    if(/\b(?:source|marketing|grow|leadlove|ceohero|scorecard|profiles|campaign|promotion)\b/i.test(title))return [{view:"grow",label:"Open growth & sources"}];
    if(/\b(?:job|dispatch|service day|closeout|scheduled)\b/i.test(title))return [{view:"jobs",label:"Open jobs"}];
    return [{view:"leads",label:"Open intake queue"}];
  }
  function workAnchor(text,href){var a=el("a",text,"btn btn-ghost btn-sm");a.href=href;a.target="_blank";a.rel="noopener noreferrer";return a;}
  function taskActions(row){var controls=el("div",null,"office-task-actions"),targets=taskWorkTargets(row).filter(function(t){return navigation.indexOf(t.view)>=0&&(!t.id||Number.isSafeInteger(t.id));});
    targets.forEach(function(t){controls.append(workAnchor(t.label,internalTarget(t.view,t.id)));});
    if(!targets.length){if(navigation.indexOf("messages")>=0)controls.append(workAnchor("Open office messages",internalTarget("messages")));else controls.append(el("span","Related work is restricted to another role.","muted"));}
    // Use only explicit contact lines or the contact number printed in a task title.
    // These buttons hand control to the employee's own phone/mail application;
    // they never place a call or send a message on their behalf.
    var contactLines=String(row.details||"").split(/\r?\n/).filter(function(line){return /^Contact:/i.test(line);}).join(" ");
    var numbers=Array.from(new Set(Array.from((String(row.title||"")+" "+contactLines).matchAll(/(?:\+1[ .-]?)?(?:\(\d{3}\)|\d{3})[ .-]\d{3}[ .-]\d{4}\b/g)).map(function(m){var digits=m[0].replace(/\D/g,"");return digits.length===10?"1"+digits:digits;}).filter(function(n){return /^1\d{10}$/.test(n);}))).slice(0,4);
    numbers.forEach(function(n){var a=el("a","Call "+n.slice(1,4)+"-"+n.slice(4,7)+"-"+n.slice(7),"btn btn-ghost btn-sm");a.href="tel:+"+n;controls.append(a);});
    var emails=Array.from(new Set(Array.from(contactLines.matchAll(/[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)+/gi)).map(function(m){return m[0].toLowerCase();}))).slice(0,4);
    emails.forEach(function(email){var a=el("a","Draft email · "+email,"btn btn-ghost btn-sm");a.href="mailto:"+encodeURIComponent(email);controls.append(a);});
    splitWorkDetails(row.details).links.forEach(function(link){var label=new URL(link).hostname;controls.append(workAnchor("Open work link · "+label,link));});
    controls.append(workAnchor("Open this task",taskTarget(row.id)));
    return controls;
  }
  function taskEditor(row,data,own,onDone){
    var box=el("form",null,"office-task-edit"), err=el("div"), status=choose(statuses,row?row.status:"pending"), outcome=input("textarea","",2500);outcome.required=Boolean(row);box.append(field("Status",status));
    var complete=el("input");complete.type="checkbox";complete.checked=status.value==="completed";
    var completeLabel=el("label",null,"office-task-check");completeLabel.append(complete,el("span","Mark completed"));box.append(completeLabel);
    complete.addEventListener("change",function(){status.value=complete.checked?"completed":"pending";outcome.required=Boolean(row)||complete.checked;});status.addEventListener("change",function(){complete.checked=status.value==="completed";outcome.required=Boolean(row)||complete.checked;});
    var title,details,workLinks,who,due,priority,privateFlag;
    if(data.primary){title=input("text",row&&row.title,180);title.required=true; var split=splitWorkDetails(row&&row.details);details=input("textarea",split.details,2500);workLinks=input("textarea",split.links.join("\n"),2500);workLinks.placeholder="https://… (one verified link per line)";who=choose(assignmentOptions(data.staff,row&&row.assigneeId),row?row.assigneeId:data.employeeId);due=input("date",row&&row.dueDate);priority=choose(priorities,row?row.priority:"normal");privateFlag=el("input");privateFlag.type="checkbox";privateFlag.checked=Boolean(row&&row.ownerOnly);privateFlag.disabled=Boolean(row);var pl=el("label",null,"office-task-check");pl.append(privateFlag,el("span","Private to James (primary owner only)"));
      privateFlag.addEventListener("change",function(){if(privateFlag.checked)who.value=String(data.employeeId);who.disabled=privateFlag.checked;});if(privateFlag.checked)who.disabled=true;
      box.prepend(field("Task title",title),field("Next action / details",details),field("Work links (optional, HTTPS; no private login or payment links)",workLinks),field("Assigned to",who),field("Due date (Atlanta)",due),field("Priority",priority),pl);
    }
    box.append(field(row?"Outcome / dated progress note (required to save)":"Initial outcome (required if completed)",outcome));var save=btn(row?"Save task":"Create task",true);save.type="submit";box.append(save,err);
    box.addEventListener("submit",async function(e){e.preventDefault();if(!active||generation!==own||save.disabled)return;save.disabled=true;err.replaceChildren(statusBox("Saving…"));
      var payload={status:status.value,outcome:outcome.value};if(row){payload.id=row.id;payload.version=row.version;}else payload.action="create";
      if(data.primary){var links=workLinks.value.split(/\r?\n/).map(function(l){return l.trim();}).filter(Boolean);if(links.length>5||links.some(function(l){return !safeExternal(l);})) {err.replaceChildren(statusBox("Enter up to five ordinary HTTPS work links without credentials or reset/checkout tokens.",true));save.disabled=false;return;}var combined=[details.value.trim()].concat(Array.from(new Set(links)).map(function(l){return "Work link: "+safeExternal(l);})).filter(Boolean).join("\n");if(combined.length>2500){err.replaceChildren(statusBox("Task details and links must fit within 2,500 characters.",true));save.disabled=false;return;}Object.assign(payload,{title:title.value,details:combined,assigneeId:Number(who.value),dueDate:due.value||null,priority:priority.value,ownerOnly:privateFlag.checked});}
      try{await api("",row?"PATCH":"POST",payload);if(active&&generation===own){onDone("Saved.");}}catch(e){report(e,err,own);}finally{save.disabled=false;}
    });return box;
  }
  function taskCard(row,data,own){var card=el("article",null,"card office-task-card"), header=el("div",null,"office-task-card-head"), title=el("h3",row.title), overdue=row.dueDate&&row.dueDate<data.today&&row.status!=="completed";header.append(title,el("span",label(priorities,row.priority),"office-priority "+row.priority));card.append(header);
    var owner=data.staff.find(function(a){return a.id===row.assigneeId;});var line=[label(statuses,row.status),row.dueDate?(overdue?"Overdue · ":"Due ")+row.dueDate:"No due date",data.primary?(owner?owner.name:"Staff account #"+row.assigneeId):"Assigned to me"];if(row.ownerOnly)line.push("Owner only");card.append(el("p",line.join(" · "),overdue?"office-overdue":"muted"));if(row.details)card.append(el("p",splitWorkDetails(row.details).details,"office-task-details"));card.append(taskActions(row));
    var recent=row.history||[];if(recent.length){var log=el("details"),summary=el("summary","Outcome history ("+recent.length+")");log.append(summary);recent.slice().reverse().forEach(function(n){var item=el("p",null,"office-task-note");item.append(el("strong",new Date(n.at).toLocaleString("en-US",{timeZone:"America/New_York"})+" · "+n.by+(n.imported?" · Imported note":"")),el("span",n.note));log.append(item);});card.append(log);}
    var edit=el("details"),eSummary=el("summary",row.status==="completed"?"Reopen or add note":"Update / complete task");edit.append(eSummary,taskEditor(row,data,own,function(message){load(message);}));card.append(edit);return card;
  }
  function importer(data,own){
    var wrap=el("details",null,"card"), summary=el("summary","Import checklist (owner only)"), help=el("p","Choose the prepared private checklist JSON. It is read locally; preview each row and confirm. Existing stable source keys are skipped, never overwritten.","muted");wrap.append(summary,help);
    var file=el("input");file.type="file";file.accept="application/json,.json";var line=el("p","", "muted"), output=el("div"),preview=btn("Preview import",true);preview.disabled=true;wrap.append(field("Checklist file",file),preview,line,output);
    var rows=null;file.addEventListener("change",async function(){preview.disabled=true;output.replaceChildren();rows=null;line.textContent="";var f=file.files&&file.files[0];if(!f)return;try{if(f.size>350000)throw Error("File exceeds 350 KB.");var obj=JSON.parse(await f.text());if(!active||own!==generation)return;var raw=Array.isArray(obj)?obj:obj.rows;if(!Array.isArray(raw)||!raw.length||raw.length>150)throw Error("Import one to 150 tasks.");rows=raw.map(function(r){var c=Object.assign({},r);if(c.assignee){var found=data.staff.filter(function(a){return a.eligible&&a.name.trim().toLowerCase()===String(c.assignee).trim().toLowerCase();});if(found.length!==1)throw Error("Cannot uniquely match active staff member: "+c.assignee);c.assigneeId=found[0].id;delete c.assignee;}return c;});line.textContent=rows.length+" rows loaded locally.";preview.disabled=false;}catch(e){line.textContent=e.message;}});
    preview.addEventListener("click",async function(){if(!rows||preview.disabled||own!==generation)return;preview.disabled=true;output.replaceChildren(statusBox("Validating import…"));var payload=rows;try{var result=await api("","POST",{action:"preview",rows:payload});if(!active||own!==generation||rows!==payload)return;output.replaceChildren(el("p",result.new+" new · "+result.existing+" existing (will be skipped)"));var list=el("ul",null,"office-import-list");result.rows.forEach(function(r){var member=data.staff.find(function(a){return a.id===r.assigneeId;});list.append(el("li",r.title+" · "+(member?member.name:r.assigneeId)+" · "+label(statuses,r.status)+" · "+label(priorities,r.priority)+(r.dueDate?" · Due "+r.dueDate:"")+(r.ownerOnly?" · Private":"")+(r.existing?" · Skip":"")));});output.append(list);var go=btn("Confirm import",true);go.disabled=result.new===0;output.append(go);go.addEventListener("click",async function(){if(go.disabled||!active||own!==generation||rows!==payload)return;go.disabled=true;try{var done=await api("","POST",{action:"import",rows:payload,previewToken:result.previewToken,confirmed:true});if(active&&own===generation)load("Imported "+done.created+" tasks; "+done.existing+" already existed.");}catch(e){report(e,output,own);}});}catch(e){report(e,output,own);}finally{if(rows)preview.disabled=false;}});return wrap;
  }
  async function load(message){if(!active)return;var own=++generation;if(controller)controller.abort();controller=new AbortController();var root=host();root.replaceChildren(el("h1","Office Tasks"),statusBox(message||"Loading assigned tasks…"));try{var data=await api(focusedTask?"?task="+focusedTask:"?page="+page+"&status="+encodeURIComponent(filter)+(assignee?"&assignee="+encodeURIComponent(assignee):""),"GET",null,controller.signal);if(!active||generation!==own)return;setBadge(data.summary);root.replaceChildren(el("h1","Office Tasks"),el("p",data.primary?"Review and assign office work. Your private tasks are visible only in your account.":"Your assigned work. Record an outcome and next step before marking complete.","muted"));if(message)root.append(statusBox(message));
      var cards=el("div",null,"office-summary");[[data.summary.open,"Open"],[data.summary.dueToday,"Due today"],[data.summary.overdue,"Overdue"]].forEach(function(p){var n=el("div",null,"card");n.append(el("strong",String(p[0])),el("span",p[1]));cards.append(n);});root.append(cards);
      if(focusedTask){var back=btn("Back to all Office Tasks");back.addEventListener("click",function(){focusedTask=null;page=1;load();});root.append(back,el("p","This link opens the same assigned task. Updates you save here appear in the task list.","muted"));}
      if(data.primary&&!focusedTask){var add=el("details",null,"card");add.append(el("summary","＋ Add task"),taskEditor(null,data,own,load));root.append(add,importer(data,own));}
      var controls=el("div",null,"office-task-controls"),st=choose([["open","Open tasks"],["all","All tasks"]].concat(statuses),filter);controls.append(field("Status",st));st.addEventListener("change",function(){filter=st.value;page=1;load();});if(data.primary){var names=choose([["","All staff"]].concat(data.staff.map(function(a){return [a.id,a.name];})),assignee);controls.append(field("Assignee",names));names.addEventListener("change",function(){assignee=names.value;page=1;load();});}var refresh=btn("Refresh");refresh.addEventListener("click",function(){load();});controls.append(refresh);if(!focusedTask)root.append(controls);
      if(!data.tasks.length)root.append(el("p","No tasks match this view.","empty"));else data.tasks.forEach(function(row){root.append(taskCard(row,data,own));});
      var paging=el("div",null,"office-task-controls");var prev=btn("Previous"),next=btn("Next");prev.disabled=page===1;next.disabled=!data.hasMore;prev.addEventListener("click",function(){page--;load();});next.addEventListener("click",function(){page++;load();});paging.append(prev,el("span","Page "+page),next);if(!focusedTask)root.append(paging);
    }catch(e){if(e.name!=="AbortError")report(e,root,own);}}
  function render(allowed,lost,nav,taskId){clear();if(!allowed){host().append(el("p","Office Tasks is not available to this account.","empty"));return;}active=true;onAuthLost=lost;navigation=Array.isArray(nav)?nav.slice():[];focusedTask=Number.isSafeInteger(taskId)&&taskId>0?taskId:null;load();}
  window.DCAOfficeTasks={render:render,clear:clear,signOut:signOut,refreshBadge:refreshBadge};
}());
