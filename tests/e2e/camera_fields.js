// Geometry-only checks for the isolated phone fixture. Do not grant access to a camera.
(async (phase) => {
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
  const get = id => document.getElementById(id);
  const preview = get("camera-view");
  const video = get("camera-video");
  const overlay = get("camera-overlay");
  const back = get("back-to-watch");
  const visits = phase.startsWith("visits-");
  const panel = get(visits ? "panel-visits" : "panel-settings");
  const select = get("setting-camera-id");
  const hint = select.closest("label").querySelector("span");
  const tabs = document.querySelector("nav.tabs");
  const align = node => node.scrollIntoView({block:"center", inline:"nearest", behavior:"instant"});
  if (phase === "center") align(select);
  if (phase === "device") align(get("device-test-start"));
  if (visits && phase !== "visits-entry") align(document.querySelectorAll(".visit-card .actions")[Number(phase.split("-").at(-1))]);
  await frame();
  await frame();
  const rect = node => node.getBoundingClientRect();
  const box = rect(preview);
  const dock = rect(tabs);
  const vv = window.visualViewport;
  const left = vv?.offsetLeft ?? 0, top = vv?.offsetTop ?? 0;
  const right = left + (vv?.width ?? innerWidth);
  const bottom = top + (vv?.height ?? innerHeight);
  const viewport = {left, top, right, bottom};
  const intersection = (a,b) => {
    if (!a || !b) return null;
    const x = Math.max(a.left,b.left), y = Math.max(a.top,b.top);
    const w = Math.min(a.right,b.right)-x, h = Math.min(a.bottom,b.bottom)-y;
    return w>0 && h>0 ? {left:x,top:y,right:x+w,bottom:y+h,width:w,height:h} : null;
  };
  const round = n => Math.round(n*10)/10;
  const tuple = r => r && [r.left,r.top,r.width,r.height].map(round);
  const available = {...viewport};
  const rail = dock.height>dock.width && dock.width<(right-left)/2;
  let edge = "none";
  if (intersection(viewport,dock)) {
    if (rail) {
      if (dock.left-left<right-dock.right) {available.left=dock.right; edge="left";}
      else {available.right=dock.left; edge="right";}
    } else if (dock.top-top<bottom-dock.bottom) {available.top=dock.bottom; edge="top";}
    else {available.bottom=dock.top; edge="bottom";}
  }
  // The compact preview has its own row. A part scrolled out of its panel cannot be tapped.
  const bounds = rect(panel);
  const style = getComputedStyle(panel);
  const content = {...available};
  if (/auto|scroll|clip|hidden/.test(style.overflowY)) {
    content.top = Math.max(content.top,bounds.top);
    content.bottom = Math.min(content.bottom,bounds.bottom);
  }
  if (/auto|scroll|clip|hidden/.test(style.overflowX)) {
    content.left = Math.max(content.left,bounds.left);
    content.right = Math.min(content.right,bounds.right);
  }
  const samples = [];
  const failures = new Set();
  const point = (r,x,y) => document.elementFromPoint(r.left+r.width*x,r.top+r.height*y);
  const visibleElement = el => {
    const css = getComputedStyle(el);
    return !el.closest("[hidden],[inert]") && el.getClientRects().length && css.visibility==="visible" && Number(css.opacity)!==0;
  };
  function measure(id,fragment,el) {
    const visible = intersection(fragment,content);
    const overlap = intersection(visible,box);
    const hits = [];
    if (visible) {
      for (const x of [.1,.5,.9]) for (const y of [.2,.5,.8]) {
        const hit = point(visible,x,y);
        hits.push(el.contains(hit) ? "ok" : preview.contains(hit) ? "camera" : hit?.id || hit?.tagName || "missing");
      }
      // Hit-test the actual dropdown arrow even when it falls beyond the rightmost grid point.
      if (el===select && fragment.right-16>=visible.left && fragment.right-16<visible.right) {
        const hit = document.elementFromPoint(fragment.right-16,visible.top+visible.height/2);
        hits.push(el.contains(hit) ? "ok" : preview.contains(hit) ? "camera" : hit?.id || hit?.tagName || "missing");
      }
      if (overlap && preview.contains(point(overlap,.5,.5))) hits.push("camera");
    }
    const covered = hits.includes("camera");
    if (covered) failures.add(id);
    const measured = {id,rect:tuple(fragment),visible:tuple(visible),overlap:tuple(overlap),hits,covered};
    if (visible) samples.push(measured);
    return measured;
  }
  const layers = {};
  for (const node of [preview,video,overlay,back]) {
    const area = rect(node);
    const shown = intersection(intersection(area,available),box);
    layers[node.id] = {rect:tuple(area),visible:tuple(shown)};
    if (!visibleElement(node) || !shown || Math.min(shown.width,shown.height)<44 ||
        shown.width<area.width-1 || shown.height<area.height-1)
      failures.add(node.id+"-clipped");
  }
  if (["left","top","width","height"].some(key=>Math.abs(rect(video)[key]-rect(overlay)[key])>1))
    failures.add("camera-overlay-misaligned");
  const backVisible = intersection(intersection(rect(back),available),box);
  if (!backVisible || back.disabled || !back.contains(point(backVisible,.5,.5))) failures.add("preview-unreachable");
  let selector = null;
  if (visits) {
    const groups = [...document.querySelectorAll(".visit-card .actions")];
    if (groups.length<8) throw Error("Missing synthetic visit actions");
    groups.forEach((group,i) => {
      const thumbnail = group.closest(".visit-card").querySelector(".thumbnail-button");
      if (!thumbnail) throw Error("Missing synthetic visit thumbnail");
      const image = measure("thumbnail-"+i,rect(thumbnail),thumbnail);
      if (image.visible && image.visible[2]>=30 && image.visible[3]>=30 && image.hits[4]!=="ok")
        failures.add(image.id+"-center");
      [...group.querySelectorAll("button")].filter(visibleElement).forEach((el,j) => {
        const row = measure("card-"+i+"-button-"+j,rect(el),el);
        if (row.visible && row.visible[2]>=30 && row.visible[3]>=30 && row.hits[4]!=="ok")
          failures.add(row.id+"-center");
        // An overlay scrollbar may take the last few pixels only while scrolling.
        // Sample the real midline, never a rounded corner of a barely visible fragment.
        const button = rect(el), y = button.top+button.height/2;
        if (row.visible && y>=content.top && y<content.bottom) {
          row.edgeMisses = [];
          for (let x=.5; x<button.width; x++) {
            const hit = document.elementFromPoint(button.left+x,y);
            if (!el.contains(hit)) row.edgeMisses.push([x,hit?.id || hit?.tagName || "missing"]);
          }
          if (row.edgeMisses.length) failures.add(row.id+"-edge");
        }
      });
    });
    if (phase!=="visits-entry") {
      const target = Number(phase.split("-").at(-1));
      if (!samples.some(x=>x.id.startsWith("card-"+target+"-") && x.hits[4]==="ok"))
        failures.add("row-unreachable");
    }
  } else {
    if (!visibleElement(hint)) throw Error("Camera hint is missing");
    const range = document.createRange();
    range.selectNodeContents(hint);
    for (const r of range.getClientRects()) if (r.width>0 && r.height>0) measure("camera-hint",r,hint);
    for (const field of document.querySelectorAll("#panel-settings select, #panel-settings input:not([type=hidden]), #panel-settings textarea")) {
      if (!visibleElement(field)) continue;
      const item = measure(field.id || field.name || field.tagName,rect(field),field);
      if (field===select) selector = item;
    }
    if (phase==="device") {
      const device=get("device-test-start");
      const row=measure(device.id,rect(device),device);
      if (!row.visible || row.visible[3]<Math.min(44,row.rect[3])-1 || row.hits[4]!=="ok")
        failures.add("device-test-unreachable");
    }
    if (!selector) throw Error("Camera selector absent from field sample");
    if (phase==="center" && (select.disabled || !selector.visible || selector.visible[3]<44 ||
        selector.visible[2]<selector.rect[2]-1 || !selector.hits.every(x=>x==="ok")))
      failures.add("camera-selector-unreachable");
  }
  return {phase,viewport:[innerWidth,innerHeight],scroll:round(scrollY),panelScroll:round(panel.scrollTop),edge,
     dock:tuple(dock),camera:tuple(box),panel:tuple(bounds),layers,entries:samples,selector,failures:[...failures]};
})
