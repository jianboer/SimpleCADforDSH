export function designTool(execute) {
  return {
    name:'simplecadfordsh_design',
    description:'Create a new editable solid from a sphere, cone, torus or rectangle/circle sketch with extrude and optional concentric through hole. Dimensions in mm. length is diameter for round solids. secondary is cone top diameter or torus tube diameter. Use apply/feature for edits.',
    parameters:{type:'object',additionalProperties:false,required:['name','profile','length','height'],properties:{
      name:{type:'string'},profile:{type:'string',enum:['rectangle','circle','sphere','cone','torus']},length:{type:'number'},origin:{type:'object',required:['x','y','z'],properties:{x:{type:'number'},y:{type:'number'},z:{type:'number'}}},
      axis:{type:'string',enum:['X','Y','Z']},secondary:{type:'number'},width:{type:'number'},height:{type:'number'},hole:{type:'number'}
    }},
    timeoutMs:180000,
    execute,
  }
}
