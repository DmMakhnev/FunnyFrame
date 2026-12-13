import {fail} from './store.mjs';

const amount=n=>new Intl.NumberFormat('ru-RU',{maximumFractionDigits:3}).format(Math.max(0,n)/1000);
export function checkBudget(store,user,total,estimate,plan=false){
  const target=plan?'всего плана':'запроса';
  if(user.budget!==null&&user.spent+user.reserved+estimate>user.budget)throw fail(`Личный лимит мастерской: для ${target} нужен резерв ${amount(estimate)} ед., доступно ${amount(user.budget-user.spent-user.reserved)} ед. Измените личный лимит в разделе «Участники». Это ограничение мастерской, не баланс провайдера.`,409);
  const limit=store.pilotBudget();
  if(limit!==null&&total+estimate>limit)throw fail(`Общий лимит мастерской: для ${target} нужен резерв ${amount(estimate)} ед., доступно ${amount(limit-total)} ед. Измените общий лимит в разделе «Мониторинг» или оставьте его пустым для работы без лимита. Это ограничение мастерской, не баланс провайдера.`,409);
}
