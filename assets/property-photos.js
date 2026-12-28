(function () {
  "use strict";
  var MAX = 3, LIMIT = 1150000, MAX_INPUT = 20000000;
  var cache = new WeakMap();
  function ref() {
    return window.crypto && typeof window.crypto.randomUUID === "function" ?
      window.crypto.randomUUID().replace(/-/g, "_") : "photos_" + Date.now() + "_" + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
  }
  function setStatus(form,msg) {
    var status=form.querySelector("[data-property-photo-status]");
    if(status)status.textContent=msg||"";
  }
  function value(form,name) {
    return String(form.elements && form.elements[name] && form.elements[name].value || "").trim();
  }
  function hidden(form,name,value) {
    var field=form.elements && form.elements[name]; if(field)field.value=value;
  }
  function decode(file) {
    if (typeof window.createImageBitmap === "function") {
      return window.createImageBitmap(file).catch(function(){return imageFallback(file);});
    }
    return imageFallback(file);
  }
  function imageFallback(file) {
    return new Promise(function(resolve,reject){
      var reader=new FileReader(); reader.onerror=reject;
      reader.onload=function(){
        var img=new Image();img.onload=function(){resolve(img);};img.onerror=reject;img.src=String(reader.result);
      };reader.readAsDataURL(file);
    });
  }
  async function stripImageMetadata(blob) {
    // Some browsers add ICC or other APP segments even to freshly painted
    // images. Keep only the bounded JPEG structure, not ancillary metadata.
    var bytes=new Uint8Array(await blob.arrayBuffer()), parts=[bytes.subarray(0,2)], pos=2;
    if(bytes[0]!==255||bytes[1]!==216)throw new Error("Photo conversion did not produce a JPEG.");
    while(pos<bytes.length-2){
      var start=pos;if(bytes[pos++]!==255)throw new Error("Invalid converted photo.");
      while(bytes[pos]===255)pos++;
      var marker=bytes[pos++];
      if(marker===218){parts.push(bytes.subarray(start));return new Blob(parts,{type:"image/jpeg"});}
      var size=bytes[pos]*256+bytes[pos+1];if(size<2||pos+size>bytes.length)throw new Error("Invalid converted photo.");
      if(!(marker>=224&&marker<=239)&&marker!==254)parts.push(bytes.subarray(start,pos+size));
      pos+=size;
    }
    throw new Error("Photo conversion could not be completed.");
  }
  // Repaint instead of sending original camera bytes: strip EXIF/location
  // metadata, constrain pixels, standardize MIME and compress for mobile.
  async function normalize(file) {
    if(file.size>MAX_INPUT||!file.size||!(/\.(jpe?g|png|webp|heic|heif)$/i.test(file.name||"")||/^image\/(jpeg|png|webp|heic|heif)$/i.test(file.type||"")))throw new Error("Choose JPG, PNG, WebP or an iPhone photo under 20 MB.");
    var img;
    try{img=await decode(file);}catch(error){throw new Error("This image format could not be opened. On iPhone, use a JPEG or take a screenshot of the photo; you can also remove the photo and continue.");}
    try{
      var width=img.width||img.naturalWidth,height=img.height||img.naturalHeight;
      if(!width||!height||width*height>100000000)throw new Error("This photo is too large. Please choose a smaller image.");
      var scale=Math.min(1,1800/Math.max(width,height)),canvas=document.createElement("canvas");
      for(var attempt=0;attempt<5;attempt++){
        canvas.width=Math.max(1,Math.round(width*scale));canvas.height=Math.max(1,Math.round(height*scale));
        var ctx=canvas.getContext("2d");if(!ctx)throw new Error("Photo conversion is not available in this browser.");
        ctx.fillStyle="#ffffff";ctx.fillRect(0,0,canvas.width,canvas.height);
        ctx.drawImage(img,0,0,canvas.width,canvas.height);
        var blob=await new Promise(function(resolve){canvas.toBlob(resolve,"image/jpeg",Math.max(.5,.88-attempt*.09));});
        if(blob&&blob.size<=LIMIT&&blob.type==="image/jpeg")return stripImageMetadata(blob);
        scale*=.8;
      }
      throw new Error("This photo could not be compressed. Choose a smaller image or remove it to continue.");
    }finally{if(typeof img.close==="function")img.close();}
  }

  async function prepare(form,options) {
    options=options||{};
    var input=form.querySelector("[data-property-photo-input]");
    if(!input||!input.files||!input.files.length){
      hidden(form,"property_photo_token","");hidden(form,"property_photo_ref","");return null;
    }
    var files=Array.from(input.files);
    if(files.length>MAX)throw new Error("Choose up to three property photos, or remove photos and continue without them.");
    var phone=String(options.phone||value(form,"phone")),email=String(options.email||value(form,"email"));
    var previous=cache.get(form), requestRef=options.bookingRef||previous&&previous.requestRef||ref();
    if(previous&&previous.requestRef===requestRef&&previous.phone===phone&&previous.email===email&&
      previous.files.length===files.length&&previous.files.every(function(f,i){return f===files[i];})&&previous.result){
      hidden(form,"property_photo_token",previous.result.token);hidden(form,"property_photo_ref",previous.result.requestRef);return previous.result;
    }
    hidden(form,"property_photo_token","");hidden(form,"property_photo_ref","");
    setStatus(form,"Preparing your photos securely…");
    try{
      var body=new FormData();
      body.append("phone",phone);body.append("email",email);body.append("requestRef",requestRef);
      for(var i=0;i<files.length;i++)body.append("photos",await normalize(files[i]),"property-"+(i+1)+".jpg");
      var response=await fetch("/api/property-photos",{method:"POST",body:body,credentials:"same-origin"});
      var data=await response.json().catch(function(){return{};});
      if(!response.ok||!data.token||data.requestRef!==requestRef)throw new Error(data.error||"Photos could not be saved. Please retry or remove photos to continue.");
      var result={token:data.token,requestRef:data.requestRef};
      hidden(form,"property_photo_token",result.token);hidden(form,"property_photo_ref",result.requestRef);
      cache.set(form,{requestRef:requestRef,phone:phone,email:email,files:files,result:result});
      setStatus(form,files.length+" photo(s) prepared. They’ll be attached when you send your request.");
      return result;
    }catch(error){setStatus(form,(error.message||"Photos could not be uploaded.")+" Your request has not been sent. Remove photos if you want to continue without them.");throw error;}
  }
  function wire() {
    document.querySelectorAll("[data-property-photo-field]").forEach(function(field){
      var form=field.closest("form"),input=field.querySelector("[data-property-photo-input]"),remove=field.querySelector("[data-property-photo-remove]");
      if(!form||!input||!remove)return;
      field.hidden=false;
      function reset(){cache.delete(form);hidden(form,"property_photo_token","");hidden(form,"property_photo_ref","");}
      input.addEventListener("change",function(){
        reset();var count=input.files?input.files.length:0;
        setStatus(form,count>MAX?"Choose up to three photos. Remove them and select again.":count?count+" photo(s) selected; they upload when you submit.":"No photos selected.");
      });
      remove.addEventListener("click",function(){input.value="";reset();setStatus(form,"Photos removed. You can continue without photos.");});
    });
  }
  window.DCAPropertyPhotos={prepare:prepare};
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",wire);else wire();
})();
