export function processSettingsView(settings={}){
  const rows=[['show_intermediates','Показывать промежуточные результаты'],['approve_plan','Согласовать план до обработки'],['approve_steps','Принимать изображение перед анимацией']];
  return `<section class="panel"><h2>Обработка материалов</h2>${rows.map(([key,label])=>`<label class="check"><input type="checkbox" data-process-preference="${key}" ${settings[key]!==false?'checked':''}>${label}</label>`).join('')}<p class="input-hint">Настройки запоминаются в этом браузере для вашего аккаунта. Применяются к новым задачам и следующим этапам открытой обработки. Уже отправленные запросы продолжаются. Готовые операции не требуют платного планирования. Свободный план принимается согласно этой настройке.</p></section>`;
}
