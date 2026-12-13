// Shared destinations for every screen size. Internal route names stay stable.
export function navigationItems(role){
  return [
    {page:'home',label:'Мастерская',icon:'home'},
    {page:'workbench',label:'Верстак',icon:'spark'},
    {page:'stories',label:'Мои работы',icon:'stories'},
    {page:'library',label:'Библиотека',icon:'library'},
    {page:'account',label:'Настройки',icon:'settings'},
    ...(role==='admin'?[{page:'admin',label:'Управление',icon:'lock'}]:[])
  ];
}
