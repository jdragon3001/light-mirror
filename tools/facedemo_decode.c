// Decode a USC ICT Facial Reflectance Field Demo .map into 512 linear-light pictures.
// Out: raw float32, [phi 16][theta 32][y][x][rgb]. Format read from the demo's own ReflectanceMap.cpp / Render.cpp / DCT.cpp.
#include <stdio.h>
#include <stdlib.h>
#include <math.h>
#include <stdint.h>
#include <string.h>
static const int zz[64]={0,1,5,6,14,15,27,28,2,4,7,13,16,26,29,42,3,8,12,17,25,30,41,43,9,11,18,24,31,40,44,53,10,19,23,32,39,45,52,54,20,22,33,38,46,51,55,60,21,34,37,47,50,56,59,61,35,36,48,49,57,58,62,63};
int main(int c,char**v){
  FILE*f=fopen(v[1],"rb"); int h[5]; if(!f||fread(h,4,5,f)!=5) return 1;
  int T=h[0],P=h[1],W=h[2],H=h[3],n=h[4],N=T*P,B=N/64;
  if(T!=32||P!=16||W<1||W>4096||H<1||H>4096||n<1) return 2;
  size_t px=(size_t)W*H; uint32_t*ix=malloc(px*12); uint8_t*b=malloc(n);
  if(fread(ix,4,px*3,f)!=px*3||fread(b,1,n,f)!=(size_t)n) return 3;
  float*o=calloc((size_t)N*px*3,4); float C[8][8];
  for(int x=0;x<8;x++)for(int u=0;u<8;u++)C[x][u]=cos((2*x+1)*u*M_PI/16)*(u?1:M_SQRT1_2)/2;
  for(int ch=0;ch<3;ch++)for(size_t p=0;p<px;p++){
    uint32_t a=ix[ch*px+p]; if(a==0xffffffff||a>=(uint32_t)n) continue;
    float q[512]={0}; int k=0; size_t i=a;
    for(;k<B&&i<(size_t)n;k++)q[k]=b[i++];                       // block averages are unsigned
    while(k<N&&i<(size_t)n){int z=b[i++]; while(z--&&k<N&&i<(size_t)n)q[k++]=(int8_t)b[i++]; if(k>=N||i>=(size_t)n)break; k+=b[i++];}
    for(int s=B-1;s>0;s--){float t=q[s];q[s]=q[s*64];q[s*64]=t;} // undo the averages-first swap, last swap first
    for(int by=0;by<P/8;by++)for(int bx=0;bx<T/8;bx++){
      float*z=q+64*(by*T/8+bx),t[8][8];
      for(int y=0;y<8;y++)for(int u=0;u<8;u++){float s=0;for(int j=0;j<8;j++)s+=C[y][j]*z[zz[j*8+u]];t[y][u]=s;}
      for(int y=0;y<8;y++)for(int x=0;x<8;x++){float s=0;for(int u=0;u<8;u++)s+=C[x][u]*t[y][u];
        o[((size_t)((by*8+y)*T+bx*8+x)*px+p)*3+ch]=s/.66f/255.f;}
    }}
  f=fopen(v[2],"wb"); fwrite(o,4,(size_t)N*px*3,f); fclose(f); printf("%d %d %d %d\n",P,T,H,W); return 0;}
