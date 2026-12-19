(function(){
  var all=function(sel){return Array.prototype.slice.call(document.querySelectorAll(sel));};

  /* Interactive missed-calls / job-value calculator */
  var calc=document.querySelector('[data-roi-calc]');
  if(calc){
    var jobEl=document.getElementById('calc-job');
    var callsEl=document.getElementById('calc-calls');
    var closeEl=document.getElementById('calc-close');
    var jobOut=document.getElementById('calc-job-out');
    var callsOut=document.getElementById('calc-calls-out');
    var closeOut=document.getElementById('calc-close-out');
    var monthlyOut=document.getElementById('calc-monthly');
    var jobsOut=document.getElementById('calc-jobs');
    var annualOut=document.getElementById('calc-annual');
    var cta=document.getElementById('calc-cta');
    var serviceInput=document.getElementById('f-service');
    var presets=all('.preset');
    var selectedTrade='AC repair';

    function fmt(n){ return '$' + Math.round(n).toLocaleString('en-US'); }
    function updateCalc(){
      var job=+jobEl.value, calls=+callsEl.value, close=+closeEl.value;
      var jobs=calls*(close/100);
      var monthly=jobs*job;
      jobOut.textContent=fmt(job);
      callsOut.textContent=calls + ' calls';
      closeOut.textContent=close + '%';
      jobsOut.textContent=jobs.toFixed(1);
      monthlyOut.textContent=fmt(monthly);
      annualOut.textContent=fmt(monthly*12);
    }

    presets.forEach(function(btn){
      btn.addEventListener('click',function(){
        presets.forEach(function(b){ b.classList.toggle('on', b===btn); });
        jobEl.value=btn.dataset.job;
        callsEl.value=btn.dataset.calls;
        closeEl.value=btn.dataset.close;
        selectedTrade=btn.dataset.trade || '';
        updateCalc();
      });
    });

    [jobEl, callsEl, closeEl].forEach(function(el){
      el.addEventListener('input', function(){
        presets.forEach(function(b){ b.classList.remove('on'); });
        updateCalc();
      });
    });

    if(cta && serviceInput){
      cta.addEventListener('click', function(){
        if(selectedTrade && !serviceInput.value){ serviceInput.value=selectedTrade; }
      });
    }
    updateCalc();
  }

  /* form validation feedback */
  function validateEmail(email){ return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email); }
  var emailInput=document.getElementById('f-email'), nameInput=document.getElementById('f-name');
  if(emailInput){
    emailInput.addEventListener('input',function(){
      emailInput.classList.toggle('input-valid',validateEmail(emailInput.value));
      emailInput.classList.toggle('input-invalid',emailInput.value && !validateEmail(emailInput.value));
    });
  }
  if(nameInput){
    nameInput.addEventListener('input',function(){
      nameInput.classList.toggle('input-valid',nameInput.value.length>2);
    });
  }

  /* mobile sticky CTA: visible once the hero has scrolled away and until the form is on screen */
  var sticky=document.getElementById('stickyCta'), hero=document.querySelector('.hero'), auditSec=document.getElementById('audit');
  if(sticky && hero && auditSec && 'IntersectionObserver' in window){
    var heroGone=false, formShown=false;
    function update(){ sticky.classList.toggle('show', heroGone && !formShown); }
    new IntersectionObserver(function(es){ heroGone=!es[0].isIntersecting; update(); },{threshold:0}).observe(hero);
    new IntersectionObserver(function(es){ formShown=es[0].isIntersecting; update(); },{threshold:0.1}).observe(auditSec);
  }
})();
