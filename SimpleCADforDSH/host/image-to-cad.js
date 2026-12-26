import {resolve} from 'node:path'

export function imageToCadTool(projectRoot,worker){
  return {
    name:'simplecadfordsh_img2cad',
    description:'Generate or revise a parametric CAD part from an image already visible in this DSH conversation. The current vision agent authors build123d source; no separate model or weights are used. Execute one iteration, check geometry and dimensions, return four rendered image paths for read_image visual review. Read the image-to-cad skill first. Never claim completion before reviewing renders against the input image. Failed iterations roll back. Use a new name for an independent part; overwrite=true only to revise that same generated part.',
    parameters:{type:'object',additionalProperties:false,required:['name','source','dimension_basis'],properties:{
      name:{type:'string',description:'Unique part stem; letters, digits, underscore and hyphen.'},
      source:{type:'string',description:'Complete build123d Python with module-level PARAMS and gen_step() returning one solid.'},
      dimension_basis:{type:'string',enum:['specified','estimated'],description:'specified only when dimensions or scale are provided; estimated for a visually approximate model.'},
      expect_size:{type:'array',items:{type:'number'},minItems:3,maxItems:3,description:'Known overall XYZ dimensions in mm. Omit if scale is unknown.'},
      ref_image:{type:'string',description:'Optional accessible local reference image path. Not required for images already in the conversation. Silhouette similarity is advisory.'},
      assumptions:{type:'array',items:{type:'string'},description:'Unknown dimensions, hidden geometry and other explicit assumptions.'},
      overwrite:{type:'boolean',description:'Default false. True only when correcting the same generated part.'},
    }},
    timeoutMs:180000,
    async execute(args,exec){
      if(typeof args.name!=='string'||!/^[\p{L}\p{N}_-]{1,64}$/u.test(args.name))throw Error('零件名只能包含文字、数字、下划线和短横线')
      if(typeof args.source!=='string'||!args.source.trim())throw Error('需要完整参数化建模源码')
      if(!['specified','estimated'].includes(args.dimension_basis))throw Error('请说明尺寸来自标注还是估算')
      if(args.dimension_basis==='specified'&&!args.expect_size)throw Error('已知尺寸模式需要 expect_size；比例未知请使用 estimated')
      if(args.expect_size&&(!Array.isArray(args.expect_size)||args.expect_size.length!==3||args.expect_size.some(n=>!Number.isFinite(n)||n<=0||n>10000)))throw Error('外形尺寸应为三个有效的毫米尺寸')
      const result=await worker({cmd:'img2cad',name:args.name,source:args.source,
        expect_size:args.expect_size,ref_image:args.ref_image,overwrite:args.overwrite===true},{signal:exec?.signal})
      const reviewImages=(result.images||[]).map(path=>({path:resolve(projectRoot,path)}))
      return {...result,name:args.name,dimension_basis:args.dimension_basis,assumptions:args.assumptions||[],
        review_images:reviewImages,visual_review:'pending',
        next_action:result.ok===false?'本轮未通过，上一版已保留。根据 error 和 qa 修正源码后重试。':
          '使用 read_image 查看 review_images，与对话中的原图逐项核对外形、孔位、数量和方向；有差异时用 overwrite=true 修正，最多三轮。estimated 模式必须告知用户尺寸未经确认。',
        ...(result.ok?{open:'/simplecadfordsh/view?name='+encodeURIComponent(args.name)}:{})}
    },
  }
}
