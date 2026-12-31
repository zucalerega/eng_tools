target triple = "wasm64-unknown-emscripten"
declare double @yy_abs(double,double)
define double @yc_cabs(double %a,double %b){
 %r=call double @yy_abs(double %a,double %b)
 ret double %r
}
declare void @yy_sqrt(ptr,double,double)
define {double,double} @yc_csqrt(double %a0,double %a1){
 %p=alloca [2 x double]
 call void @yy_sqrt(ptr %p,double %a0,double %a1)
 %r=load {double,double},ptr %p
 ret {double,double} %r
}
declare void @yy_exp(ptr,double,double)
define {double,double} @yc_cexp(double %a0,double %a1){
 %p=alloca [2 x double]
 call void @yy_exp(ptr %p,double %a0,double %a1)
 %r=load {double,double},ptr %p
 ret {double,double} %r
}
declare void @yy_div(ptr,double,double,double,double)
define {double,double} @yc___divdc3(double %a0,double %a1,double %a2,double %a3){
 %p=alloca [2 x double]
 call void @yy_div(ptr %p,double %a0,double %a1,double %a2,double %a3)
 %r=load {double,double},ptr %p
 ret {double,double} %r
}
define <2 x float> @yc___divsc3(float %a,float %b,float %c,float %d){
 %a1=fpext float %a to double
 %b1=fpext float %b to double
 %c1=fpext float %c to double
 %d1=fpext float %d to double
 %r=call {double,double} @yc___divdc3(double %a1,double %b1,double %c1,double %d1)
 %x=extractvalue {double,double} %r,0
 %y=extractvalue {double,double} %r,1
 %x1=fptrunc double %x to float
 %y1=fptrunc double %y to float
 %v=insertelement <2 x float> undef,float %x1,i32 0
 %w=insertelement <2 x float> %v,float %y1,i32 1
 ret <2 x float> %w
}
declare i32 @yc_lround(double)
define <2 x i32> @yc_lround2(<2 x double> %v){
 %a=extractelement <2 x double> %v,i32 0
 %b=extractelement <2 x double> %v,i32 1
 %x=call i32 @yc_lround(double %a)
 %y=call i32 @yc_lround(double %b)
 %p=insertelement <2 x i32> undef,i32 %x,i32 0
 %q=insertelement <2 x i32> %p,i32 %y,i32 1
 ret <2 x i32> %q
}
