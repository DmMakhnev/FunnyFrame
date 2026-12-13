export const PHOTO_ACTIONS=[{id:'restore',label:'Восстановить'},{id:'enhance',label:'Детализация / Upscale'},{id:'color',label:'Цветность'},{id:'stylize',label:'Стилизация'},{id:'edit',label:'Редактирование'},{id:'animate',label:'Оживить'}];
export const PHOTO_PRESETS=[{id:'restore-color-animate',label:'Восстановить, раскрасить и оживить',actions:['restore','color','animate'],sample:'girl'},{id:'restore-animate',label:'Восстановить и оживить',actions:['restore','animate'],sample:'forest'},{id:'enhance-animate',label:'Улучшить и оживить',actions:['enhance','animate'],sample:'fox'},{id:'restore-color',label:'Восстановить и добавить цвет',actions:['restore','color'],sample:'girl'}];
export function canonicalPhotoActions(selected){return PHOTO_ACTIONS.filter(a=>selected.includes(a.id)).map(a=>a.id);}
export function photoRequestText(selected,comment=''){return [...PHOTO_ACTIONS.filter(a=>selected.includes(a.id)).map(a=>a.label+' фотографию'),comment.trim()].filter(Boolean).join('\n');}
export const PHOTO_TASK_FIELDS={image_restore_color:{restore_color:'Восстановление и цветность одним запросом'},image_restore:{restore:'Восстановление фотографии',enhance:'Улучшение качества'},image_color:{color:'Естественная цветность'},video:{animate:'Лёгкое оживление'}};
export function selectedPhotoPreset(selected,presetId){
 const preset=PHOTO_PRESETS.find(p=>p.id===presetId);
 if(preset&&JSON.stringify(canonicalPhotoActions(selected))!==JSON.stringify(preset.actions))throw new Error('Состав пресета изменён. Выберите пресет повторно или отдельные операции');
 if(presetId&&!preset)throw new Error('Неизвестный пресет');return preset;
}
export function photoQuickPlan(selected,duration=5,tasks={},presetId=null){
 if(!Array.isArray(selected)||!selected.length||selected.some(id=>!PHOTO_ACTIONS.some(a=>a.id===id)))throw new Error('Выберите операции обработки фотографии');
 if(selected.includes('edit')||selected.includes('stylize'))throw new Error('Для редактирования или стилизации опишите желаемый результат');
 const preset=selectedPhotoPreset(selected,presetId),steps=[];
 const task=key=>{if(typeof tasks[key]!=='string'||!tasks[key].trim())throw new Error('Администратору нужно настроить задание операции: '+key);return tasks[key].replaceAll('{{duration}}',String(duration));};
 if(preset&&selected.includes('restore')&&selected.includes('color'))steps.push({operation:'image_edit',processing_profile:'combined',title:'Восстановление и цветность · пресет',instruction:task('restore_color')});
 else for(const action of canonicalPhotoActions(selected).filter(a=>a!=='animate'))steps.push({operation:'image_edit',processing_profile:action==='color'?'colorization':'restoration',title:PHOTO_ACTIONS.find(a=>a.id===action).label,instruction:task(action)});
 if(selected.includes('animate'))steps.push({operation:'video',title:'Лёгкое оживление',duration,instruction:task('animate')});
 const summary=preset?'Пресет: '+preset.label:canonicalPhotoActions(selected).map(a=>PHOTO_ACTIONS.find(x=>x.id===a).label).join(' → ');return {summary,normalized_request:summary,steps};
}
export function photoRequestEstimate(selected,presetId,quotes){
 const preset=selectedPhotoPreset(selected,presetId);let result=0;
 if(preset&&selected.includes('restore')&&selected.includes('color'))result+=quotes.image_restore_color?.estimate||0;
 else for(const a of selected.filter(a=>a!=='animate'))result+=quotes[a==='color'?'image_color':['restore','enhance'].includes(a)?'image_restore':'image_edit']?.estimate||0;
 return result+(selected.includes('animate')?(quotes.video?.estimate||0):0);
}

export function photoOperationIssue(selected,comment=''){
 if(selected.includes('edit')&&!comment.replace(/^Стиль: .*$/gm,'').trim())return 'Опишите, что убрать, добавить или изменить на фотографии';
 if(selected.includes('stylize')&&!comment.trim())return 'Выберите стиль или опишите его своими словами';
 return '';
}

export function photoExecutionHint(selected,presetId=null){
 if(!selected.length)return '';
 if(presetId){const p=selectedPhotoPreset(selected,presetId);return 'Пресет «'+p.label+'»: '+(selected.includes('restore')&&selected.includes('color')?'восстановление и цветность одним запросом':'обработка изображения')+(selected.includes('animate')?', затем отдельная анимация':'')+'.';}
 return 'Отдельные операции: '+canonicalPhotoActions(selected).map(a=>PHOTO_ACTIONS.find(x=>x.id===a).label).join(' → ')+'. Каждый этап выполняется отдельным запросом.';
}
