#include "engine.h"
#include <math.h>
#include <float.h>
void bolt_matmul_f32(const float*a,const float*b,float*out,size_t m,size_t n,size_t k){for(size_t i=0;i<m;i++)for(size_t j=0;j<n;j++){float s=0;for(size_t p=0;p<k;p++)s+=a[i*k+p]*b[p*n+j];out[i*n+j]=s;}}
void bolt_rmsnorm_f32(float*out,const float*x,const float*w,size_t n,float eps){double s=0;for(size_t i=0;i<n;i++)s+=(double)x[i]*x[i];float inv=1.0f/sqrtf((float)(s/(double)n)+eps);for(size_t i=0;i<n;i++)out[i]=x[i]*inv*w[i];}
void bolt_softmax_f32(float*x,size_t n){if(!n)return;float mx=-FLT_MAX;for(size_t i=0;i<n;i++)if(x[i]>mx)mx=x[i];double s=0;for(size_t i=0;i<n;i++){x[i]=expf(x[i]-mx);s+=x[i];}if(s>0){float inv=(float)(1.0/s);for(size_t i=0;i<n;i++)x[i]*=inv;}}
void bolt_silu_f32(float*x,size_t n){for(size_t i=0;i<n;i++)x[i]/=1.0f+expf(-x[i]);}
void bolt_rope_f32(float*x,size_t d,size_t pos,float theta){for(size_t i=0;i<d/2;i++){float f=1.0f/powf(theta,2.0f*(float)i/(float)d),a=(float)pos*f,c=cosf(a),s=sinf(a),u=x[2*i],v=x[2*i+1];x[2*i]=u*c-v*s;x[2*i+1]=u*s+v*c;}}
void bolt_quantize_q8_0(const float*in,signed char*out,float*scale,size_t n){float mx=0;for(size_t i=0;i<n;i++)if(fabsf(in[i])>mx)mx=fabsf(in[i]);*scale=mx>0?mx/127.0f:1.0f;for(size_t i=0;i<n;i++){float q=nearbyintf(in[i]/(*scale));if(q>127)q=127;if(q< -127)q=-127;out[i]=(signed char)q;}}
void bolt_dequantize_q8_0(const signed char*in,float scale,float*out,size_t n){for(size_t i=0;i<n;i++)out[i]=(float)in[i]*scale;}
