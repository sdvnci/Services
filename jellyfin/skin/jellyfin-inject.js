<script>
(function(){
  /* The pill is OUR state, not Jellyfin's. MUI's active class churns while a
     route renders (drops, re-applies), which made the highlight bounce on slow
     clients. We paint one item ourselves and only re-sync after the real active
     item has disagreed for 600ms straight. */
  var homeExact=/^#(\/(home)?)?\/?$/i;
  var moreRoute=/^#\/(movies|tv|mixed|music|playlist|livetv|recordings|guide|suggestions|books|folders|homevideos|boxsets|playlists)/i;
  var detailRoute=/^#\/details/i;
  var selected=null, mismatchSince=0;

  function items(){
    var bar=document.querySelector('.MuiAppBar-root');
    if(!bar) return [];
    return [].slice.call(bar.querySelectorAll('.MuiStack-root > a, .MuiStack-root > button'));
  }
  function activeItem(){
    return items().filter(function(x){ return x.classList.contains('MuiButton-textPrimary'); })[0] || null;
  }
  function select(el){
    var it=items();
    it.forEach(function(x){ x.classList.toggle('tv-tap', x===el); });
    selected=el; mismatchSince=0;
    if(el!==it[0]) document.body.classList.remove('tv-route-home');
    if(el!==it[it.length-1]) document.body.classList.remove('tv-route-more');
  }
  function target(){
    var a=activeItem(); if(a) return a;
    var h=location.hash||'';
    if(homeExact.test(h)) return items()[0]||null;
    if(moreRoute.test(h)){ var b=items().filter(function(x){ return x.tagName==='BUTTON'; }); return b[b.length-1]||null; }
    return null;
  }
  function flag(){
    var h=location.hash||'#/';
    document.body.classList.toggle('tv-login', /^#\/login/i.test(h));
    /* detail routes need a real class: the SPA leaves .itemDetailPage on the
       page element, so a :has() check leaks transparency onto library pages */
    document.body.classList.toggle('tv-page-detail', detailRoute.test(h));
    var a=activeItem();
    document.body.classList.toggle('tv-route-home',
      !a && homeExact.test(h) && (!selected || selected===items()[0]));
    document.body.classList.toggle('tv-route-more',
      !a && moreRoute.test(h) && (!selected || selected===items()[items().length-1]));
  }

  /* ---------------- home hero ----------------
     A featured banner above the shelves: continue-watching (else newest) title,
     fanart + logo + meta + Play/More. Built here because CSS can't query. */
  var heroBusy=false, heroBuild=null;

  function buildHero(pick){
    var el=document.createElement('div'); el.className='tv-hero';
    var art=document.createElement('div'); art.className='tv-hero-art';
    if((pick.BackdropImageTags||[]).length){
      art.style.backgroundImage='url("/Items/'+pick.Id+'/Images/Backdrop/0?maxWidth=1920&quality=88")';
    }
    var scrim=document.createElement('div'); scrim.className='tv-hero-scrim';
    var body=document.createElement('div'); body.className='tv-hero-body';
    if(pick.ImageTags && pick.ImageTags.Logo){
      var lg=document.createElement('img'); lg.className='tv-hero-logo';
      lg.src='/Items/'+pick.Id+'/Images/Logo?maxHeight=190&quality=92'; lg.alt=pick.Name;
      body.appendChild(lg);
    } else {
      var h1=document.createElement('h1'); h1.className='tv-hero-title'; h1.textContent=pick.Name;
      body.appendChild(h1);
    }
    var mins=pick.RunTimeTicks?Math.round(pick.RunTimeTicks/600000000):0;
    var meta=document.createElement('div'); meta.className='tv-hero-meta';
    var bits=[pick.ProductionYear,
              pick.Type==='Series'?'Series':(mins?Math.floor(mins/60)+'h '+(mins%60)+'m':''),
              pick.CommunityRating?('\u2605 '+pick.CommunityRating.toFixed(1)):''];
    bits.filter(Boolean).forEach(function(t){
      var sp=document.createElement('span'); sp.textContent=t; meta.appendChild(sp);
    });
    var actions=document.createElement('div'); actions.className='tv-hero-actions';
    var play=document.createElement('button'); play.className='tv-hero-btn play';
    play.textContent='\u25B6 Play';
    play.onclick=function(){ location.hash = pick.Type==='Series' ? '#/details?id='+pick.Id : '#/video?id='+pick.Id; };
    var more=document.createElement('button'); more.className='tv-hero-btn more';
    more.textContent='More Info';
    more.onclick=function(){ location.hash='#/details?id='+pick.Id; };
    actions.appendChild(play); actions.appendChild(more);
    body.appendChild(meta); body.appendChild(actions);
    el.appendChild(art); el.appendChild(scrim); el.appendChild(body);
    return el;
  }

  function ensureHero(){
    var h=location.hash||'';
    if(!homeExact.test(h)){
      var old=document.querySelector('.tv-hero');
      if(old) old.remove();
      document.body.classList.remove('tv-has-hero');
      return;
    }
    var sec=document.querySelector('.homeSectionsContainer');
    if(!sec) return;
    if(sec.querySelector('.tv-hero')){ document.body.classList.add('tv-has-hero'); return; }
    if(heroBusy || !window.ApiClient || !ApiClient.getCurrentUserId) return;
    heroBusy=true;
    ApiClient.getItems(ApiClient.getCurrentUserId(), {
      Limit:14, Recursive:true, IncludeItemTypes:'Movie,Series',
      SortBy:'DatePlayed,DateCreated', SortOrder:'Descending',
      Fields:'BackdropImageTags,ImageTags,ProductionYear,RunTimeTicks,UserData,CommunityRating',
      ImageTypeLimit:1, EnableImageTypes:'Backdrop,Logo,Primary'
    }).then(function(res){
      var list=(res && res.Items) || [];
      var resume=list.filter(function(i){ return i.UserData && i.UserData.PlaybackPositionTicks>0 && !i.UserData.Played; });
      /* rotate the banner: continue-watching first, and every visit advances one
         slot so it isn't the same title forever */
      /* rotating pool: keep watching first, then fill with recent additions —
         a single in-progress item must not freeze the banner */
      var seen={}, pool=[];
      resume.concat(list).forEach(function(i){
        if(!i || !i.Id || seen[i.Id] || pool.length>=8) return;
        seen[i.Id]=1; pool.push(i);
      });
      if(!pool.length) return;
      var idx=0;
      try{ idx=parseInt(localStorage.getItem('tv-hero-idx')||'0',10) || 0; }catch(e){}
      var pick=pool[idx % pool.length];
      try{ localStorage.setItem('tv-hero-idx', String((idx+1) % 1000)); }catch(e){}
      if(!pick || !pick.Id) return;
      var sec2=document.querySelector('.homeSectionsContainer');
      if(!sec2 || !homeExact.test(location.hash||'') || sec2.querySelector('.tv-hero')) return;
      sec2.prepend(buildHero(pick));
      document.body.classList.add('tv-has-hero');
    })['catch'](function(){}).then(function(){ heroBusy=false; });
  }

  /* ---------------- back button ----------------
     Two places lose the way out: the video overlay (no exit control at all) and
     a season's own details page (nothing links back to the series). One button,
     two modes. */
  var seasonCache={};

  function detailId(){
    var m=(location.hash||'').match(/^#\/details\?.*?[?&]id=([a-f0-9]+)/i) || (location.hash||'').match(/^#\/details\?id=([a-f0-9]+)/i);
    return m ? m[1] : null;
  }
  function playerBack(){
    if(history.length>1) history.back(); else location.hash='#/home';
    [700, 1600].forEach(function(ms){
      setTimeout(function(){
        var c=document.querySelector('.videoPlayerContainer');
        if(!c) return;
        var vid=c.querySelector('video');
        if(vid){ try{ vid.pause(); vid.removeAttribute('src'); vid.load(); }catch(e){} }
        c.remove();
        document.body.classList.remove('hide-scroll');
      }, ms);
    });
  }
  function seasonBack(parentId){
    return function(){ location.hash='#/details?id='+parentId; };
  }
  /* the OSD is mouse-driven: moving the pointer shows the controls, idling hides
     them. The back button follows the same rule with its own 3s timer. */
  var backTimer=null;
  function pokeBack(){
    document.body.classList.add('tv-back-on');
    clearTimeout(backTimer);
    backTimer=setTimeout(function(){ document.body.classList.remove('tv-back-on'); }, 3000);
  }
  ['mousemove','pointerdown','keydown','touchstart'].forEach(function(ev){
    window.addEventListener(ev, pokeBack, { passive:true, capture:true });
  });

  function ensureBack(){
    var v=document.querySelector('.videoPlayerContainer');
    var playing=!!v && v.getBoundingClientRect().width>0;
    var id=detailId();
    if(id && seasonCache[id]===undefined && window.ApiClient && ApiClient.getItem){
      seasonCache[id]='pending';
      ApiClient.getItem(ApiClient.getCurrentUserId(), id).then(function(it){
        seasonCache[id]=(it && it.Type==='Season') ? (it.SeriesId || null)
          : (it && it.Type==='Episode') ? (it.SeasonId || it.SeriesId || null)
          : null;
      })['catch'](function(){ seasonCache[id]=null; });
    }
    var mode=null, parentId=null;
    if(playing) mode='player';
    else if(id && typeof seasonCache[id]==='string' && seasonCache[id]!=='pending' && seasonCache[id]){ mode='season'; parentId=seasonCache[id]; }

    var b=document.getElementById('tv-back');
    if(!mode){ if(b) b.remove(); document.body.classList.remove('tv-back-on'); return; }
    if(!b){
      b=document.createElement('button'); b.id='tv-back'; b.type='button';
      b.setAttribute('aria-label','Back');
      b.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>';
      document.body.appendChild(b);
    }
    if(b.dataset.mode!==mode || !b.dataset.inited){
      b.dataset.mode=mode; b.dataset.inited='1';
      if(mode==='player') pokeBack();
      b.onclick = mode==='player' ? playerBack : seasonBack(parentId);
    } else if(mode==='season' && b.dataset.parent!==parentId){
      b.dataset.parent=parentId;
      b.onclick=seasonBack(parentId);
    }
  }

  /* ---------- YouTube series: no seasons — a flat, YouTube-style video wall ---------- */
  var ytKind={}, ytInFlight={}, ytEps={}, ytSortMode='latest';
  function ytCheck(id){
    if(ytKind[id]!==undefined) return ytKind[id];
    if(!(window.ApiClient && ApiClient.getItem && ApiClient.getCurrentUserId)) return 'pending';
    ytKind[id]='pending';
    ApiClient.getItem(ApiClient.getCurrentUserId(), id).then(function(it){
      ytKind[id] = !!(it && it.Type==='Series' && (it.Path||'').indexOf('/uploads/youtube/')>=0);
    })['catch'](function(){ ytKind[id]=false; });
    return 'pending';
  }
  function ytVisible(el){ return !!(el && el.getClientRects && el.getClientRects().length); }
  function ytDur(ticks){
    if(!ticks) return '';
    var s=Math.round(ticks/10000000), h=Math.floor(s/3600), m=Math.floor((s%3600)/60), sec=s%60;
    return h>0 ? (h+':'+('0'+m).slice(-2)+':'+('0'+sec).slice(-2)) : (m+':'+('0'+sec).slice(-2));
  }
  function ytAgo(str){
    if(!str) return '';
    var t=Date.parse(str); if(isNaN(t)) return '';
    var s=Math.max(0,(Date.now()-t)/1000);
    if(s<60) return 'just now';
    if(s<3600) return Math.floor(s/60)+' min ago';
    if(s<86400) { var h=Math.floor(s/3600); return h+' hour'+(h>1?'s':'')+' ago'; }
    if(s<2592000) { var d=Math.floor(s/86400); return d+' day'+(d>1?'s':'')+' ago'; }
    if(s<31536000) { var mo=Math.floor(s/2592000); return mo+' month'+(mo>1?'s':'')+' ago'; }
    var y=Math.floor(s/31536000); return y+' year'+(y>1?'s':'')+' ago';
  }
  function ytCard(e){
    var a=document.createElement('a'); a.className='tv-yt-card'; a.href='#/details?id='+e.Id;
    var th=document.createElement('div'); th.className='tv-yt-thumb';
    var im=document.createElement('div'); im.className='tv-yt-thumbimg';
    if(e.ImageTags && e.ImageTags.Primary){
      im.style.backgroundImage='url("'+ApiClient.getUrl('Items/'+e.Id+'/Images/Primary',{fillWidth:640,quality:90,tag:e.ImageTags.Primary})+'")';
    }
    th.appendChild(im);
    var dur=ytDur(e.RunTimeTicks);
    if(dur){ var d=document.createElement('span'); d.className='tv-yt-dur'; d.textContent=dur; th.appendChild(d); }
    a.appendChild(th);
    var ti=document.createElement('div'); ti.className='tv-yt-title'; ti.textContent=e.Name||''; a.appendChild(ti);
    var sub=document.createElement('div'); sub.className='tv-yt-sub';
    sub.textContent = ytAgo(e.PremiereDate) || (e.IndexNumber!=null? ('Episode '+e.IndexNumber) : '');
    a.appendChild(sub);
    a.dataset.idx = (e.IndexNumber==null ? -1 : e.IndexNumber);
    return a;
  }
  function ytSortGrid(grid){
    var cards=[].slice.call(grid.children);
    cards.sort(function(a,b){
      var x=+a.dataset.idx, y=+b.dataset.idx;
      return ytSortMode==='oldest' ? x-y : y-x;
    });
    cards.forEach(function(c){ grid.appendChild(c); });
  }
  function ytChips(grid){
    var bar=document.createElement('div'); bar.className='tv-yt-chips';
    [['latest','Latest'],['oldest','Oldest']].forEach(function(m){
      var b=document.createElement('button'); b.type='button'; b.className='tv-yt-chip'; b.textContent=m[1];
      b.setAttribute('aria-pressed', ytSortMode===m[0] ? 'true':'false');
      b.onclick=function(){
        ytSortMode=m[0];
        [].slice.call(bar.children).forEach(function(x){ x.setAttribute('aria-pressed', x===b?'true':'false'); });
        ytSortGrid(grid);
      };
      bar.appendChild(b);
    });
    return bar;
  }
  function renderYtSeries(id, eps){
    [].slice.call(document.querySelectorAll('#tv-yt-episodes')).forEach(function(n){
      if(n.dataset.series===id || !ytVisible(n)) n.remove();
    });
    ytEps[id]=eps||[];
    if(!eps || !eps.length) return;
    var wrap=document.createElement('div'); wrap.id='tv-yt-episodes'; wrap.className='detailSection tv-yt-eps'; wrap.dataset.series=id;
    var sec=document.createElement('div'); sec.className='verticalSection detailVerticalSection';
    var grid=document.createElement('div'); grid.className='tv-yt-grid';
    eps.forEach(function(e){ grid.appendChild(ytCard(e)); });
    sec.appendChild(ytChips(grid));
    sec.appendChild(grid);
    wrap.appendChild(sec);
    var seasonsTitle=null, secs=document.querySelectorAll('.sectionTitle');
    for(var i=0;i<secs.length;i++){
      if(secs[i].textContent.trim()!=='Seasons') continue;
      var pre=secs[i].closest('.detailVerticalSection')||secs[i].closest('.detailSection');
      var inLivePage = ytVisible(secs[i]) || (pre && pre.parentElement && ytVisible(pre.parentElement));
      if(inLivePage){ seasonsTitle=secs[i]; break; }
    }
    var seasonsSec = seasonsTitle ? (seasonsTitle.closest('.detailVerticalSection')||seasonsTitle.closest('.detailSection')) : null;
    var holder = seasonsSec ? seasonsSec.parentElement : null;
    if(!holder){
      var dss=document.querySelectorAll('.detailSection');
      for(var k=0;k<dss.length;k++){ if(ytVisible(dss[k])){ holder=dss[k]; break; } }
    }
    if(holder) holder.insertBefore(wrap, seasonsSec || null);
    else { wrap.style.display='none'; document.body.appendChild(wrap); }
    ytSortGrid(grid);
  }
  function hideYtSections(){
    var titles=document.querySelectorAll('.sectionTitle');
    for(var i=0;i<titles.length;i++){
      if(!ytVisible(titles[i])) continue;
      var txt=titles[i].textContent.trim();
      if(txt==='Seasons' || txt==='Next Up'){
        var s=titles[i].closest('.detailVerticalSection')||titles[i].closest('.detailSection');
        if(s && s.style.display!=='none') s.style.display='none';
      }
    }
  }
  function ensureYoutube(){
    var id=detailId();
    var k=id ? ytCheck(id) : false;
    if(k!==true){
      if(document.body.classList.contains('tv-yt-series')) document.body.classList.remove('tv-yt-series');
      return;
    }
    document.body.classList.add('tv-yt-series');
    var walls=document.querySelectorAll('#tv-yt-episodes'), existing=null;
    for(var q=0;q<walls.length;q++){ if(ytVisible(walls[q])) existing=walls[q]; }
    if(existing && existing.dataset.series===id){ hideYtSections(); return; }
    if(ytEps[id] && ytEps[id].length){ renderYtSeries(id, ytEps[id]); hideYtSections(); return; }
    var now=Date.now();
    if(ytInFlight[id] && now - ytInFlight[id] < 1500) return;
    ytInFlight[id]=now;
    ApiClient.getJSON(ApiClient.getUrl('Shows/'+id+'/Episodes',{Fields:'ImageTags,Overview,PremiereDate,RunTimeTicks,ProviderIds,Path',_:'cb'+now})).then(function(res){
      ytInFlight[id]=0;
      var items=(res && res.Items) || [];
      if(items.length){ renderYtSeries(id, items); hideYtSections(); }
    })['catch'](function(){ ytInFlight[id]=0; });
  }

  /* ---------- YouTubeSync settings page: enrich the channel list ---------- */
  var ytAdminMap=null, ytAdminLoading=false;
  function ytAdminSeries(){
    if(ytAdminMap) return ytAdminMap;
    if(ytAdminLoading) return null;
    if(!(window.ApiClient && ApiClient.getCurrentUserId && ApiClient.getCurrentUserId())) return null;
    ytAdminLoading=true;
    ApiClient.getJSON(ApiClient.getUrl('Users/'+ApiClient.getCurrentUserId()+'/Views')).then(function(v){
      var yt=(v.Items||[]).filter(function(x){return x.Name==='YouTube';})[0];
      if(!yt){ ytAdminMap={}; ytAdminLoading=false; return null; }
      return ApiClient.getJSON(ApiClient.getUrl('Items',{ParentId:yt.Id, IncludeItemTypes:'Series', Recursive:true})).then(function(r){
        var m={};
        (r.Items||[]).forEach(function(it){ m[it.Name]={Id:it.Id, Tag:(it.ImageTags||{}).Primary}; });
        ytAdminMap=m; ytAdminLoading=false;
      });
    })['catch'](function(){ ytAdminLoading=false; });
    return null;
  }
  var YT_ADMIN_CSS = "#YouTubeSyncConfigPage #sourcesList{display:flex !important;flex-direction:column !important;flex-wrap:nowrap !important;gap:10px;width:100% !important;overflow:visible !important;padding:0;margin-top:8px}#YouTubeSyncConfigPage #sourcesList .listItem{display:flex !important;align-items:center !important;gap:16px;width:auto !important;max-width:100%;padding:14px 16px !important;border:1px solid rgba(255,255,255,.09) !important;border-radius:16px !important;background:rgba(255,255,255,.035) !important;overflow:visible !important}#YouTubeSyncConfigPage #sourcesList .listItem:hover{background:rgba(255,255,255,.06) !important}#YouTubeSyncConfigPage #sourcesList .listItem>div{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:5px}#YouTubeSyncConfigPage .yt-src-thumb{width:64px;height:64px;flex:0 0 64px;border-radius:50%;object-fit:cover;background:rgba(255,255,255,.08);box-shadow:0 0 0 1px rgba(255,255,255,.08) inset}#YouTubeSyncConfigPage #sourcesList .yt-src-name{font-size:18px;font-weight:700;letter-spacing:.01em;color:#fff}#YouTubeSyncConfigPage .yt-src-meta{display:flex;flex-wrap:wrap;gap:6px;margin:0}#YouTubeSyncConfigPage .yt-src-chip{font-size:12px;line-height:1.5;padding:1px 9px;border-radius:999px;background:rgba(255,255,255,.09);color:rgba(255,255,255,.82);white-space:nowrap}#YouTubeSyncConfigPage .yt-src-chip.yt-src-url{background:transparent;border:1px solid rgba(255,255,255,.14);color:rgba(255,255,255,.58);max-width:300px;overflow:hidden;text-overflow:ellipsis}#YouTubeSyncConfigPage .yt-src-desc{font-size:13px !important;line-height:1.45 !important;color:rgba(255,255,255,.5) !important;display:-webkit-box !important;-webkit-line-clamp:2;-webkit-box-orient:vertical;white-space:normal !important;overflow:hidden !important;text-overflow:clip !important;margin:0 !important}#YouTubeSyncConfigPage #sourcesList .listItem button{flex:0 0 auto;border-radius:999px !important;box-shadow:none !important;font-size:13px !important;font-weight:600;min-width:0;padding:9px 16px !important}#YouTubeSyncConfigPage #sourcesList button[data-editidx]{background:rgba(255,255,255,.1) !important;color:#fff !important}#YouTubeSyncConfigPage #sourcesList button[data-editidx]:hover{background:rgba(255,255,255,.18) !important}#YouTubeSyncConfigPage #sourcesList button[data-delidx]{background:transparent !important;color:#ff8078 !important}#YouTubeSyncConfigPage #sourcesList button[data-delidx]:hover{background:rgba(255,90,80,.14) !important}#YouTubeSyncConfigPage #addSourceBtn{border-radius:999px !important;background:#fff !important;color:#0b0b0b !important;font-weight:700;box-shadow:none !important}#YouTubeSyncConfigPage #addSourceBtn:hover{background:#e9e9e9 !important}@media(max-width:760px){#YouTubeSyncConfigPage #sourcesList .listItem{flex-wrap:wrap}#YouTubeSyncConfigPage .yt-src-thumb{width:48px;height:48px;flex-basis:48px}}";
  function ytAdminDecorate(){
    if(!document.getElementById('YouTubeSyncConfigPage')) return;
    if(!document.getElementById('yt-admin-style')){
      var st=document.createElement('style'); st.id='yt-admin-style'; st.textContent=YT_ADMIN_CSS;
      document.head.appendChild(st);
    }
    var list=document.getElementById('sourcesList');
    if(!list) return;
    var map=ytAdminSeries();
    if(map===null) return;
    var rows=list.children;
    for(var i=0;i<rows.length;i++){
      var li=rows[i];
      if(li.dataset && li.dataset.ytAdmin==='1') continue;
      var inner=li.firstElementChild;
      if(!inner || !inner.children || inner.children.length<2) continue;
      li.dataset.ytAdmin='1';
      var nameEl=inner.children[0], metaEl=inner.children[1], descEl=inner.children[2];
      var name=(nameEl.textContent||'').trim();
      nameEl.className='yt-src-name';
      var parts=(metaEl.textContent||'').split('•').map(function(x){return x.trim();}).filter(Boolean);
      metaEl.textContent='';
      metaEl.className='yt-src-meta fieldDescription';
      parts.forEach(function(t){
        var sp=document.createElement('span');
        sp.className='yt-src-chip'+(/^https?:\/\//i.test(t)?' yt-src-url':'');
        sp.textContent=t; metaEl.appendChild(sp);
      });
      if(descEl) descEl.className='yt-src-desc fieldDescription';
      var s=map[name];
      var img=document.createElement('img'); img.className='yt-src-thumb'; img.alt='';
      if(s && s.Tag) img.src=ApiClient.getUrl('Items/'+s.Id+'/Images/Primary',{fillWidth:120,quality:90,tag:s.Tag});
      li.insertBefore(img, inner);
    }
    var sig=[];
    for(var s2=0;s2<rows.length;s2++){
      var r2=rows[s2]; var nm=r2.querySelector('.yt-src-name');
      var mu=r2.querySelector('.yt-src-url');
      var dc=r2.querySelector('.yt-src-desc');
      var chips=[]; var cc=r2.querySelectorAll('.yt-src-chip');
      for(var z=0;z<cc.length;z++) chips.push(cc[z].textContent);
      sig.push((nm?nm.textContent:r2.textContent.slice(0,40))+'|'+(mu?mu.textContent:'')+'|'+(dc?dc.textContent:'')+'|'+chips.join('~'));
    }
    var sigStr=sig.join('||');
    if(window.__ytAdminSig===undefined){ window.__ytAdminSig=sigStr; }
    else if(sigStr!==window.__ytAdminSig){
      window.__ytAdminSig=sigStr;
      clearTimeout(window.__ytAdminSaveT);
      window.__ytAdminSaveT=setTimeout(function(){
        var sb=document.getElementById('saveBtn');
        if(sb && document.getElementById('YouTubeSyncConfigPage')){
          sb.click();
          setTimeout(function(){
            try{
              fetch(ApiClient.getUrl('ScheduledTasks/Running/13d05c5156726caf988af2d3e574b15c'),
                {method:'POST', headers:{'Authorization':'MediaBrowser Token="'+ApiClient.accessToken()+'"'}});
            }catch(e){}
          }, 1500);
        }
      }, 350);
    }
  }

  function tick(){
    var t=target();
    if(!selected){
      if(t) select(t);
    } else if(t && t!==selected){
      if(!mismatchSince) mismatchSince=performance.now();
      else if(performance.now()-mismatchSince>600) select(t);
    } else {
      mismatchSince=0;
    }
    flag();
    document.body.classList.toggle('tv-tap-pending', !!(selected && t && t!==selected));
    ensureHero();
    ensureBack();
    try { ensureYoutube(); } catch (err) { window.__ytErr = String((err && err.stack) || err); }
    try { ytAdminDecorate(); } catch (err) {}
  }

  document.addEventListener('pointerdown', function(e){
    var t=e.target; if(!t || !t.closest) return;
    var mi=t.closest('[role=menuitem]');
    if(mi){
      var menu=mi.closest('[role=menu]');
      var btns=items().filter(function(x){ return x.tagName==='BUTTON'; });
      var moreBtn=btns[btns.length-1];
      if(menu && moreBtn){
        var same = moreBtn.getAttribute('aria-controls')===menu.id;
        if(!same){ var mr=menu.getBoundingClientRect(), br=moreBtn.getBoundingClientRect();
                   same = Math.abs(mr.left-br.left) < 48; }
        if(same) select(moreBtn);
      }
      return;
    }
    var el=t.closest('.MuiStack-root > a');
    if(el) select(el);
  }, true);


  /* ---------- Downloads: native Download menu -> server prepare -> saved in this browser (OPFS) ---------- */
  (function(){
    if(window.__ytDlHooked) return; window.__ytDlHooked=true;
    var DIR_NAME='yt-offline';
    var YTDL_VER='6';
    var ytSaveProgress={};
    var ytDlSaving={};
    var ytDlResumed={};
    function vidFromItem(it){
      if(!it) return '';
      if(it.ProviderIds && it.ProviderIds.youtube) return it.ProviderIds.youtube;
      var m=/\[([A-Za-z0-9_-]{11})\]/.exec(it.Path||''); return m ? m[1] : '';
    }
    function toastEl(){
      var t=document.getElementById('yt-dl-toast');
      if(!t){ t=document.createElement('div'); t.id='yt-dl-toast'; t.className='yt-dl-toast'; document.body.appendChild(t); }
      return t;
    }
    function showToast(text, pct){
      var t=toastEl(); t.style.display='block';
      while(t.firstChild) t.removeChild(t.firstChild);
      var l=document.createElement('div'); l.className='yt-dl-toast-text'; l.textContent=text||''; t.appendChild(l);
      if(pct!=null){
        var bar=document.createElement('div'); bar.className='yt-dl-toast-bar';
        var fill=document.createElement('div'); fill.className='yt-dl-toast-fill';
        fill.style.width=Math.max(0,Math.min(100,pct)).toFixed(0)+'%';
        bar.appendChild(fill); t.appendChild(bar);
      }
    }
    function hideToastSoon(ms){ setTimeout(function(){ var t=document.getElementById('yt-dl-toast'); if(t) t.style.display='none'; }, ms); }
    function mb(bytes){ return (bytes/1048576).toFixed(1)+' MB'; }
    function authHeaders(){ return {'Authorization':'MediaBrowser Token="'+ApiClient.accessToken()+'"'}; }
    function fetchJson(url){
      return fetch(url,{headers:authHeaders()}).then(function(r){ if(!r.ok) throw new Error('HTTP '+r.status); return r.json(); });
    }
    function reportDlError(msg){
      try{ fetch('/YouTubeSync/client-log?msg='+encodeURIComponent('v'+YTDL_VER+' '+msg+' | '+location.origin+location.pathname+' | '+(navigator.userAgent||'')),{method:'POST',keepalive:true})['catch'](function(){}); }catch(e){}
    }
    function fail(err){ var m=(err && err.message ? err.message : String(err)); reportDlError(m); showToast('Download failed: '+m, null); hideToastSoon(8000); }
    function opfsSupported(){ return !!(navigator.storage && navigator.storage.getDirectory); }
    function opfsDir(){
      return navigator.storage.getDirectory().then(function(root){ return root.getDirectoryHandle(DIR_NAME,{create:true}); });
    }
    function readJsonFile(dir, name){
      return dir.getFileHandle(name).then(function(h){ return h.getFile(); }).then(function(f){ return f.text(); }).then(function(t){ return JSON.parse(t); });
    }
    function listSaved(){
      if(!opfsSupported()) return Promise.resolve([]);
      return opfsDir().then(function(dir){
        var out=[];
        var it=dir.values();
        function step(){
          return it.next().then(function(r){
            if(r.done) return out.sort(function(a,b){ return (b.savedAt||0)-(a.savedAt||0); });
            var h=r.value;
            if(h && h.kind==='file' && /\.json$/.test(h.name)){
              return readJsonFile(dir, h.name).then(function(meta){ if(meta && meta.videoId) out.push(meta); })
                ['catch'](function(){}).then(step);
            }
            return step();
          });
        }
        return step();
      })['catch'](function(){ return []; });
    }
    /* Wait for the server-side preparation (mux to mp4) to finish, updating the toast. */
    function waitPrepared(vid){
      return fetchJson(ApiClient.getUrl('YouTubeSync/download-start/'+vid)).then(watch);
      function watch(job){
        if(job.state==='ready') return job;
        if(job.state==='failed') throw new Error(job.error||'preparation failed');
        var pct=null, txt='Preparing download…';
        if(job.estimatedBytes>0 && job.progressBytes>0){
          var done=Math.min(job.progressBytes, job.estimatedBytes);
          pct=Math.max(0, Math.min(99, done*100/job.estimatedBytes));
          txt='Preparing download… '+mb(done)+' of '+mb(job.estimatedBytes);
        } else if(job.estimatedBytes>0){
          txt='Preparing download… (about '+mb(job.estimatedBytes)+')';
        } else if(job.progressBytes>0){
          txt='Preparing download… '+mb(job.progressBytes);
        }
        showToast(txt, pct);
        return new Promise(function(res){ setTimeout(res, 1200); })
          .then(function(){ return fetchJson(ApiClient.getUrl('YouTubeSync/download-status/'+vid)); })
          .then(watch);
      }
    }
    function getSignedFileUrl(vid){
      return fetchJson(ApiClient.getUrl('YouTubeSync/download-link/'+vid)).then(function(link){
        return ApiClient.getUrl('YouTubeSync/download-file/'+vid,{exp:link.exp,sig:link.sig});
      });
    }
    function ytDlFetchFile(vid){
      var direct=ApiClient.getUrl('YouTubeSync/download-file/'+vid);
      return fetch(direct,{headers:authHeaders()}).then(function(resp){
        if(resp.ok) return resp;
        return resp.text().then(function(t){
          return getSignedFileUrl(vid).then(function(u){ return fetch(u,{headers:authHeaders()}); }).then(function(r2){
            if(r2.ok) return r2;
            return r2.text().then(function(t2){ throw new Error('direct HTTP '+resp.status+' '+t.slice(0,100)+' / signed HTTP '+r2.status+' '+t2.slice(0,100)); });
          });
        });
      });
    }
    function saveToBrowser(vid, itemId, title){
      if(!opfsSupported()) return saveToFile(vid).then(function(){ return true; });
      if(ytDlSaving[vid]) return Promise.resolve(false);
      ytDlSaving[vid]=true;
      try{ localStorage.setItem('yt-dl-pending-'+vid, JSON.stringify({vid:vid,itemId:itemId||'',title:title||'',ts:Date.now()})); }catch(e){}
      showToast('Preparing download…', null);
      return waitPrepared(vid).then(function(job){
        return ytDlFetchFile(vid).then(function(resp){
          var total=parseInt(resp.headers.get('content-length')||'0',10);
          return opfsDir().then(function(dir){
            return dir.getFileHandle(vid+'.mp4',{create:true}).then(function(fh){ return fh.createWritable(); }).then(function(writable){
              var reader=resp.body.getReader(); var got=0;
              function pump(){
                return reader.read().then(function(r){
                  if(r.done) return writable.close();
                  return writable.write(r.value).then(function(){
                    got+=r.value.byteLength;
                    var pct=total?Math.max(0,Math.min(100,got*100/total)):null;
                    if(pct!=null){ ytSaveProgress[vid]=Math.floor(pct); if(typeof updateDlCards==='function'){ try{ updateDlCards(); }catch(e){} } }
                    showToast('Saving on this device… '+mb(got)+(total?' of '+mb(total):''), pct);
                    return pump();
                  });
                });
              }
              return pump().then(function(){
                // store the thumbnail so the list works without the server
                var thumbP=Promise.resolve();
                if(itemId){
                  thumbP=ApiClient.getItem(ApiClient.getCurrentUserId(), itemId).then(function(it){
                    var tag=it && it.ImageTags && it.ImageTags.Primary;
                    if(!tag) return;
                    return fetch(ApiClient.getUrl('Items/'+itemId+'/Images/Primary',{fillWidth:480,quality:80,tag:tag})).then(function(r){ return r.ok?r.blob():null; }).then(function(blob){
                      if(!blob) return;
                      return dir.getFileHandle(vid+'.thumb',{create:true}).then(function(th){ return th.createWritable(); }).then(function(tw){ return tw.write(blob).then(function(){ return tw.close(); }); });
                    });
                  })['catch'](function(){});
                }
                return thumbP.then(function(){
                  var meta={videoId:vid,title:(job.title||title||vid),fileName:job.fileName||'',size:got,savedAt:Date.now()};
                  return dir.getFileHandle(vid+'.json',{create:true}).then(function(mh){ return mh.createWritable(); })
                    .then(function(mw){ return mw.write(new Blob([JSON.stringify(meta)],{type:'application/json'})).then(function(){ return mw.close(); }); })
                    .then(function(){ return meta; });
                });
              })['catch'](function(err){ try{ writable.abort(); }catch(e){} throw err; });
            });
          });
        });
      }).then(function(meta){
        try { navigator.storage.persist && navigator.storage.persist(); } catch(e){}
        delete ytSaveProgress[vid]; delete ytDlSaving[vid];
        try{ localStorage.removeItem('yt-dl-pending-'+vid); }catch(e){}
        if(typeof refreshDlSaved==='function') refreshDlSaved();
        if(typeof updateDlCards==='function') updateDlCards();
        showToast('Saved on this device: '+meta.title, 100); hideToastSoon(3200);
        refreshDeviceButton();
        return true;
      })['catch'](function(err){ delete ytSaveProgress[vid]; delete ytDlSaving[vid]; try{ localStorage.removeItem('yt-dl-pending-'+vid); }catch(e){} fail(err); return false; });
    }
    /* Save a real file into the browser's Downloads folder (the earlier behaviour). */
    function saveToFile(vid){
      showToast('Preparing download…', null);
      return waitPrepared(vid).then(function(){ return getSignedFileUrl(vid); }).then(function(url){
        showToast('Starting file download…', 100);
        var a=document.createElement('a'); a.href=url; a.download=''; a.style.display='none';
        document.body.appendChild(a); a.click();
        setTimeout(function(){ a.remove(); hideToastSoon(600); }, 800);
        return true;
      })['catch'](function(err){ fail(err); return false; });
    }
    /* ---------- "On this device" library + player ---------- */
    function closeModal(id){ var m=document.getElementById(id); if(m){ if(m._cleanup) m._cleanup(); m.remove(); } }
    function openPlayer(meta, file){
      closeModal('yt-dev-list');
      var url=URL.createObjectURL(file);
      var wrap=document.createElement('div'); wrap.id='yt-player-modal'; wrap.className='yt-player-modal';
      var top=document.createElement('div'); top.className='yt-player-top';
      var title=document.createElement('div'); title.className='yt-player-title'; title.textContent=meta.title||meta.videoId; top.appendChild(title);
      var close=document.createElement('button'); close.type='button'; close.className='yt-player-close'; close.textContent='Close'; top.appendChild(close);
      var video=document.createElement('video'); video.className='yt-player-video'; video.controls=true; video.autoplay=true; video.src=url;
      wrap.appendChild(top); wrap.appendChild(video);
      wrap._cleanup=function(){ try{ video.pause(); }catch(e){} URL.revokeObjectURL(url); };
      close.onclick=function(){ closeModal('yt-player-modal'); };
      document.body.appendChild(wrap);
    }
    function playSaved(meta){
      opfsDir().then(function(dir){ return dir.getFileHandle(meta.videoId+'.mp4'); }).then(function(fh){ return fh.getFile(); })
        .then(function(file){ openPlayer(meta, file); })['catch'](fail);
    }
    function deleteSaved(meta){
      opfsDir().then(function(dir){
        return Promise.all(['mp4','thumb','json'].map(function(ext){ return dir.removeEntry(meta.videoId+'.'+ext)['catch'](function(){}); }));
      }).then(refreshDeviceButton)['catch'](fail);
    }
    function openDeviceList(){
      closeModal('yt-dev-list');
      var wrap=document.createElement('div'); wrap.id='yt-dev-list'; wrap.className='yt-dev-modal';
      var box=document.createElement('div'); box.className='yt-dev-box';
      var head=document.createElement('div'); head.className='yt-dev-head';
      var h=document.createElement('div'); h.className='yt-dev-title'; h.textContent='Downloaded on this device'; head.appendChild(h);
      var off=document.createElement('a'); off.className='yt-dev-close'; off.href='/YouTubeSync/offline'; off.textContent='Offline page'; off.target='_blank'; off.rel='noopener'; head.appendChild(off);
      var close=document.createElement('button'); close.type='button'; close.className='yt-dev-close'; close.textContent='Close'; close.onclick=function(){ closeModal('yt-dev-list'); }; head.appendChild(close);
      var body=document.createElement('div'); body.className='yt-dev-body';
      box.appendChild(head); box.appendChild(body); wrap.appendChild(box);
      wrap.addEventListener('click', function(e){ if(e.target===wrap) closeModal('yt-dev-list'); });
      document.body.appendChild(wrap);
      listSaved().then(function(items){
        if(!items.length){ var empty=document.createElement('div'); empty.className='yt-dev-empty'; empty.textContent='Nothing saved in this browser yet. Use Download on a video.'; body.appendChild(empty); return; }
        items.forEach(function(meta){
          var row=document.createElement('div'); row.className='yt-dev-row';
          var thumb=document.createElement('div'); thumb.className='yt-dev-thumb'; row.appendChild(thumb);
          opfsDir().then(function(dir){ return dir.getFileHandle(meta.videoId+'.thumb'); }).then(function(h){ return h.getFile(); }).then(function(f){
            var u=URL.createObjectURL(f); thumb.style.backgroundImage='url("'+u+'")'; row._thumbUrl=u;
          })['catch'](function(){});
          var info=document.createElement('div'); info.className='yt-dev-info';
          var nm=document.createElement('div'); nm.className='yt-dev-name'; nm.textContent=meta.title||meta.videoId; info.appendChild(nm);
          var sub=document.createElement('div'); sub.className='yt-dev-sub'; sub.textContent=(meta.size?mb(meta.size):'')+(meta.savedAt?(' · '+new Date(meta.savedAt).toLocaleDateString()):''); info.appendChild(sub);
          row.appendChild(info);
          var btns=document.createElement('div'); btns.className='yt-dev-btns';
          var play=document.createElement('button'); play.type='button'; play.className='yt-dev-btn'; play.textContent='Play'; play.onclick=function(){ playSaved(meta); }; btns.appendChild(play);
          var file=document.createElement('button'); file.type='button'; file.className='yt-dev-btn'; file.textContent='Save file'; file.onclick=function(){ saveToFile(meta.videoId); }; btns.appendChild(file);
          var del=document.createElement('button'); del.type='button'; del.className='yt-dev-btn yt-dev-del'; del.textContent='Delete'; del.onclick=function(){ deleteSaved(meta); closeModal('yt-dev-list'); }; btns.appendChild(del);
          row.appendChild(btns);
          body.appendChild(row);
        });
      });
    }
    function refreshDeviceButton(){
      listSaved().then(function(items){
        var b=document.getElementById('yt-dev-btn');
        if(!items.length){ if(b) b.remove(); return; }
        if(!b){ b=document.createElement('button'); b.id='yt-dev-btn'; b.type='button'; b.className='yt-dev-fab'; b.onclick=openDeviceList; document.body.appendChild(b); }
        b.textContent='On this device ('+items.length+')';
      });
    }
    refreshDeviceButton();
    /* ---------- downloads page: device check + progress ---------- */
    var YT_DL_LIB='7fc6210a85b15ae86be2948a98007a0e';
    var ytDlItems={}, ytDlInfo={}, ytDlStatus={}, ytDlSaved={}, ytDlSavedTs=0;
    function ytDlRoute(){ return (location.hash||'').toLowerCase().indexOf(YT_DL_LIB)>=0; }
    function ytDlHashItemId(){ var m=/[?&]id=([0-9a-fA-F]{32})/.exec(location.hash||''); return m?m[1]:''; }
    function ytDlResumePending(){
      if(!opfsSupported()) return;
      try{
        for(var i=localStorage.length-1;i>=0;i--){
          var k=localStorage.key(i);
          if(!k || k.indexOf('yt-dl-pending-')!==0) continue;
          var rec=null; try{ rec=JSON.parse(localStorage.getItem(k)||'null'); }catch(e){}
          if(!rec || !rec.vid || Date.now()-(rec.ts||0)>12*3600*1000){ localStorage.removeItem(k); continue; }
          if(ytDlSaved[rec.vid] || ytDlSaving[rec.vid]){ localStorage.removeItem(k); continue; }
          if(!ytDlResumed[rec.vid]){ ytDlResumed[rec.vid]=true; saveToBrowser(rec.vid, rec.itemId, rec.title); }
        }
      }catch(e){}
    }
    function refreshDlSaved(){
      listSaved().then(function(items){
        var m={}; items.forEach(function(it){ if(it&&it.videoId) m[it.videoId]=it; });
        ytDlSaved=m; ytDlSavedTs=Date.now();
        try{ ytDlResumePending(); }catch(e){}
      })['catch'](function(){});
    }
    function ytDlItemInfo(itemId){
      if(ytDlInfo[itemId]) return Promise.resolve(ytDlInfo[itemId]);
      if(!ytDlItems[itemId]){
        var p=ApiClient.getItem(ApiClient.getCurrentUserId(), itemId).then(function(it){
          var path=(it&&it.Path)||'';
          var isDl=/\/uploads\/youtube_saved\//i.test(path);
          var info={id:itemId,item:it,isDl:isDl,vid:isDl?vidFromItem(it):'',title:(it&&it.Name)||'',path:path};
          if(isDl){ ytDlInfo[itemId]=info; }
          return info;
        })['catch'](function(){ return {id:itemId,isDl:false,vid:'',title:'',path:''}; });
        ytDlItems[itemId]=p;
      }
      return ytDlItems[itemId];
    }
    function ytDlStatusFor(vid){
      var s=ytDlStatus[vid];
      var now=Date.now();
      if(!s){ s={state:'absent',pct:0,ts:0,loading:false,error:''}; ytDlStatus[vid]=s; }
      if(!s.loading && now-s.ts>1500){
        s.loading=true; s.ts=now;
        fetchJson(ApiClient.getUrl('YouTubeSync/download-status/'+vid)).then(function(job){
          s.loading=false; s.ts=Date.now(); s.error=job.error||'';
          if(job.state==='preparing'||job.state==='queued'){
            s.state=job.state;
            if(job.estimatedBytes>0){
              var done=Math.max(0,Math.min(job.progressBytes||0,job.estimatedBytes));
              s.pct=Math.max(0,Math.min(99,Math.floor(done*100/job.estimatedBytes)));
            } else { s.pct=null; s.bytes=job.progressBytes||0; }
          } else if(job.state==='failed'){ s.state='failed'; s.pct=0; }
          else if(job.state==='ready'){ s.state='ready'; s.pct=0; }
          else { s.state='absent'; s.pct=0; }
          try{ updateDlCards(); }catch(e){}
        })['catch'](function(){
          s.loading=false; s.ts=Date.now(); s.state='absent'; s.pct=0; s.error='';
          try{ updateDlCards(); }catch(e){}
        });
      }
      return s;
    }
    function ytDlRenderCard(card, vid, savedMeta){
      card.classList.add('yt-dl-card');
      card.setAttribute('data-yt-dl-vid',vid);
      var holder=card.querySelector('.cardScalable')||card;
      var overlay=holder.querySelector('.yt-dl-card-overlay');
      var badge=holder.querySelector('.yt-dl-card-saved');
      if(savedMeta){
        card.classList.remove('yt-dl-card-blocked');
        if(overlay) overlay.remove();
        if(!badge){ badge=document.createElement('div'); badge.className='yt-dl-card-saved'; badge.textContent='On this device'; holder.appendChild(badge); }
        return;
      }
      var sp=ytSaveProgress[vid];
      var s=(sp!=null)?{state:'saving',pct:sp}:ytDlStatusFor(vid);
      if(!opfsSupported() && s.state==='ready'){
        // Plain HTTP (LAN) has no OPFS; a prepared server copy is playable and Download saves a file.
        card.classList.remove('yt-dl-card-blocked');
        if(overlay) overlay.remove();
        if(badge) badge.remove();
        return;
      }
      card.classList.add('yt-dl-card-blocked');
      if(badge) badge.remove();
      if(!overlay){
        overlay=document.createElement('div'); overlay.className='yt-dl-card-overlay';
        overlay.innerHTML='<div class="yt-dl-card-pct"></div><div class="yt-dl-card-bar"><div class="yt-dl-card-fill"></div></div>';
        holder.appendChild(overlay);
      }
      var pct=(s.pct==null)?null:s.pct;
      var ready=(s.state==='ready');
      overlay.querySelector('.yt-dl-card-pct').textContent=ready?'Ready':(pct==null?'…':(pct+'%'));
      overlay.querySelector('.yt-dl-card-fill').style.width=(ready?100:(pct==null?12:Math.max(0,Math.min(100,pct))))+'%';
      overlay.title=(s.state==='preparing'||s.state==='saving')?'Downloading — not playable until saved on this device':(s.state==='failed'?'Download failed':(s.state==='ready'?'Ready on the server — use Download to save it on this device':'Not on this device'));
    }
    function updateDlCards(){
      if(!ytDlRoute()) return;
      if(Date.now()-ytDlSavedTs>3000) refreshDlSaved();
      var cards=document.querySelectorAll('.card[data-id]');
      for(var i=0;i<cards.length;i++){
        (function(card){
          var id=card.getAttribute('data-id')||'';
          if(!/^[0-9a-fA-F]{32}$/.test(id)) return;
          ytDlItemInfo(id).then(function(info){
            if(!info.isDl || !info.vid) return;
            ytDlRenderCard(card, info.vid, ytDlSaved[info.vid]);
          })['catch'](function(){});
        })(cards[i]);
      }
    }
    function ytDlBlockedMessage(vid){
      var sp=ytSaveProgress[vid];
      var s=(sp!=null)?{state:'saving',pct:sp}:(ytDlStatus[vid]||{state:'absent',pct:0,error:''});
      if(s.state==='preparing'||s.state==='queued'||s.state==='saving'){
        var pct=(s.pct==null?'…':(s.pct+'%'));
        ytDlStatusFor(vid);
        showToast('Still downloading — '+pct+' — playable here once it is saved on this device.',null);
        hideToastSoon(4200);
      } else if(s.state==='failed'){
        showToast('Download failed'+(s.error?': '+s.error:'')+' — use Download in the menu to retry.',null);
        hideToastSoon(4500);
      } else if(s.state==='ready'){
        showToast('Ready on the server — use Download in the menu to save it on this device.',null);
        hideToastSoon(4200);
      } else {
        showToast('Not downloaded on this device (0%) — use Download in the menu to save it here.',null);
        hideToastSoon(4200);
      }
    }
    function ytDlPlayOrBlock(info, ev){
      if(!opfsSupported()){
        var cur=info && info.vid ? ytDlStatus[info.vid] : null;
        if(cur && cur.state==='ready') return; // let Jellyfin play the prepared server copy
        if(ev){
          ev.preventDefault(); ev.stopPropagation();
          if(ev.stopImmediatePropagation) ev.stopImmediatePropagation();
        }
        if(!info || !info.vid) return;
        ytDlStatusFor(info.vid);
        ytDlBlockedMessage(info.vid);
        return;
      }
      if(ev){
        ev.preventDefault(); ev.stopPropagation();
        if(ev.stopImmediatePropagation) ev.stopImmediatePropagation();
      }
      if(!info || !info.vid) return;
      var meta=ytDlSaved[info.vid];
      if(meta){ playSaved(meta); return; }
      ytDlStatusFor(info.vid);
      ytDlBlockedMessage(info.vid);
    }
    document.addEventListener('click', function(e){
      try{
        var t=e.target;
        if(!t || !t.closest) return;
        var card=t.closest('.card[data-id]');
        var act=t.closest('.cardOverlayButton, .cardOverlayFab-primary, [role="menuitem"]');
        var actText=act?((act.title||'')+' '+(act.getAttribute('aria-label')||'')+' '+(act.innerText||'')).toLowerCase():'';
        var isPlay=act && (act.classList.contains('cardOverlayFab-primary') || /(^|[^a-z])play([^a-z]|$)/.test(actText));
        if(card && isPlay && ytDlRoute()){
          var vid=card.getAttribute('data-yt-dl-vid');
          if(vid){ ytDlPlayOrBlock({vid:vid},e); return; }
          var cid=card.getAttribute('data-id')||'';
          if(/^[0-9a-fA-F]{32}$/.test(cid)){
            if(opfsSupported()){
              e.preventDefault(); e.stopPropagation(); if(e.stopImmediatePropagation) e.stopImmediatePropagation();
              ytDlItemInfo(cid).then(function(info){ if(info.isDl && info.vid) ytDlPlayOrBlock(info,null); });
            } else {
              var syncInfo=ytDlInfo[cid];
              if(syncInfo && syncInfo.isDl && syncInfo.vid) ytDlPlayOrBlock(syncInfo,e);
            }
          }
          return;
        }
        if(ytDlRoute() && opfsSupported()){
          var allBtn=t.closest('.btnPlayAll, button, a');
          if(allBtn){
            var atxt=((allBtn.innerText||'')+' '+(allBtn.getAttribute('aria-label')||'')+' '+(allBtn.title||'')).trim().toLowerCase();
            if(atxt==='play all' || atxt.indexOf('play all')===0){
              e.preventDefault(); e.stopPropagation(); if(e.stopImmediatePropagation) e.stopImmediatePropagation();
              showToast('Pick a downloaded video to play from this device — items that are not saved here stay locked.',null);
              hideToastSoon(4200);
              return;
            }
          }
          var menu=t.closest('[role="menuitem"]');
          if(menu){
            var mtxt=((menu.innerText||'')||'').trim().toLowerCase();
            if(mtxt==='play' || mtxt.indexOf('play all from here')===0){
              e.preventDefault(); e.stopPropagation(); if(e.stopImmediatePropagation) e.stopImmediatePropagation();
              showToast('Pick a downloaded video to play from this device — items that are not saved here stay locked.',null);
              hideToastSoon(4200);
              return;
            }
          }
        }
        var detailBtn=t.closest('.btnPlay');
        if(detailBtn){
          var did=ytDlHashItemId();
          if(did){
            var info=ytDlInfo[did];
            if(info && info.isDl && info.vid){ ytDlPlayOrBlock(info,e); return; }
          }
        }
      }catch(err){}
    }, true);
    document.addEventListener('dblclick', function(e){
      try{
        if(!ytDlRoute()) return;
        var t=e.target;
        var card=t && t.closest?t.closest('.card[data-id]'):null;
        if(!card) return;
        var vid=card.getAttribute('data-yt-dl-vid');
        if(vid){ ytDlPlayOrBlock({vid:vid},e); }
      }catch(err){}
    }, true);
    refreshDlSaved();
    setInterval(function(){
      try{
        var did=ytDlHashItemId();
        if(did) ytDlItemInfo(did);
        updateDlCards();
      }catch(e){}
    }, 500);
    try {
      if('serviceWorker' in navigator){
        navigator.serviceWorker.register('/YouTubeSync/sw.js',{scope:'/YouTubeSync/offline'}).then(function(reg){ if(reg && reg.update) reg.update(); })['catch'](function(){});
      }
    } catch (e) {}
    var origClick=HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click=function(){
      try {
        var href=this.getAttribute('href')||'';
        var m=/\/Items\/([0-9a-fA-F]{32})\/Download(?:[?#]|$)/.exec(href);
        if(m && window.ApiClient && ApiClient.getItem && ApiClient.getCurrentUserId && ApiClient.getCurrentUserId()){
          var anchor=this, itemId=m[1];
          ApiClient.getItem(ApiClient.getCurrentUserId(), itemId).then(function(it){
            var vid=vidFromItem(it);
            if(!vid || !/^[A-Za-z0-9_-]{11}$/.test(vid)){
              var p=(it&&it.Path)||'';
              if(it && /\/uploads\/youtube(_saved)?\//.test(p) && /^(Series|Season|Folder|BoxSet)$/.test(it.Type||'')){
                showToast('Download works per video - open the video and choose Download.'); hideToastSoon(4000);
                return;
              }
              origClick.call(anchor); return;
            }
            saveToBrowser(vid, itemId, (it&&it.Name)||'');
          })['catch'](function(){ origClick.call(anchor); });
          return;
        }
      } catch (err) {}
      return origClick.apply(this, arguments);
    };
  })();

  window.__yt = { kind: ytKind, inflight: ytInFlight, eps: ytEps, built: ytEps, sort: function(){ return ytSortMode; } };
  setInterval(tick, 120);
  tick();
})();
</script></body>