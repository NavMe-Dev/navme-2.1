// Build-time line-of-sight tests against the entire scanned campus.
#include <algorithm>
#include <cmath>
#include <numeric>
#include <vector>
struct V {float x,y,z; float at(int i)const{return i==0?x:i==1?y:z;}};
static V sub(V a,V b){return {a.x-b.x,a.y-b.y,a.z-b.z};}
static V cross(V a,V b){return {a.y*b.z-a.z*b.y,a.z*b.x-a.x*b.z,a.x*b.y-a.y*b.x};}
static float dot(V a,V b){return a.x*b.x+a.y*b.y+a.z*b.z;}
struct Tri {V a,b,c;};
struct Node {V lo,hi;int left,right,start,end;};
static const Tri *mesh;
static std::vector<int> ids;
static std::vector<Node> tree;
static std::vector<V> centers;
static int build(int first,int end){
  Node n={{1e30f,1e30f,1e30f},{-1e30f,-1e30f,-1e30f},-1,-1,first,end};
  for(int i=first;i<end;i++){
    const auto &t=mesh[ids[i]];
    for(V p:{t.a,t.b,t.c}){
      n.lo={std::min(n.lo.x,p.x),std::min(n.lo.y,p.y),std::min(n.lo.z,p.z)};
      n.hi={std::max(n.hi.x,p.x),std::max(n.hi.y,p.y),std::max(n.hi.z,p.z)};
    }
  }
  int index=tree.size();tree.push_back(n);
  if(end-first>12){
    V d=sub(n.hi,n.lo);int axis=d.x>d.y?0:1;if(d.z>d.at(axis))axis=2;
    int mid=(first+end)/2;
    std::nth_element(ids.begin()+first,ids.begin()+mid,ids.begin()+end,[axis](int a,int b){return centers[a].at(axis)<centers[b].at(axis);});
    tree[index].left=build(first,mid);tree[index].right=build(mid,end);
  }
  return index;
}
extern "C" void initialize(const Tri* triangles,int count){
  mesh=triangles;ids.resize(count);std::iota(ids.begin(),ids.end(),0);centers.resize(count);
  for(int i=0;i<count;i++){auto t=mesh[i];centers[i]={(t.a.x+t.b.x+t.c.x)/3,(t.a.y+t.b.y+t.c.y)/3,(t.a.z+t.b.z+t.c.z)/3};}
  tree.clear();tree.reserve(count/3);build(0,count);std::vector<V>().swap(centers);
}
static bool hit(int index,V o,V d,V inv,float limit){
  const Node &n=tree[index];float lo=.001f,hi=limit;
  for(int k=0;k<3;k++){
    float a=(n.lo.at(k)-o.at(k))*inv.at(k),b=(n.hi.at(k)-o.at(k))*inv.at(k);
    lo=std::max(lo,std::min(a,b));hi=std::min(hi,std::max(a,b));if(lo>hi)return false;
  }
  if(n.left>=0)return hit(n.left,o,d,inv,limit)||hit(n.right,o,d,inv,limit);
  for(int i=n.start;i<n.end;i++){
    auto &t=mesh[ids[i]];V ab=sub(t.b,t.a),ac=sub(t.c,t.a),p=cross(d,ac);float det=dot(ab,p);
    if(std::abs(det)<1e-9f)continue;
    V a=sub(o,t.a);float u=dot(a,p)/det;if(u<0||u>1)continue;
    V q=cross(a,ab);float v=dot(d,q)/det;if(v<0||u+v>1)continue;
    float s=dot(ac,q)/det;if(s>.001f&&s<limit)return true;
  }
  return false;
}
static bool blocked(V eye,V p,float endMargin){
  V d=sub(p,eye);float length=std::sqrt(dot(d,d));if(length<=endMargin)return false;
  V inv={1/(d.x==0?1e-20f:d.x),1/(d.y==0?1e-20f:d.y),1/(d.z==0?1e-20f:d.z)};
  return hit(0,eye,d,inv,1-endMargin/length);
}
extern "C" void calibrate(V *eyes,int count){
  for(int i=0;i<count;i++){
    V a=eyes[i],b=a;a.z+=.34f;b.z-=.34f;
    if(blocked(a,b,.01f))eyes[i].z+=1.6f;
  }
}
extern "C" void select_scans(const Tri* triangles,int count,const V* eyes,const int* nearest,int k,int* output){
  for(int i=0;i<count;i++){
    const auto &t=triangles[i];V p={(t.a.x+t.b.x+t.c.x)/3,(t.a.y+t.b.y+t.c.y)/3,(t.a.z+t.b.z+t.c.z)/3};
    V norm=cross(sub(t.b,t.a),sub(t.c,t.a));float mag=std::max(1e-8f,std::sqrt(dot(norm,norm)));
    int best=-1;float bestScore=1e30f;
    for(int j=0;j<k;j++){
      int id=nearest[i*k+j];V eye=eyes[id],d=sub(eye,p);float len=std::sqrt(dot(d,d));if(len>30)break;
      float angle=dot(norm,d)/(mag*std::max(.001f,len));
      float score=len/(.35f+std::abs(angle))*(angle<0?1.5f:1.f);
      if(score>=bestScore||blocked(eye,p,.055f))continue;
      best=id;bestScore=score;
    }
    output[i]=best;
  }
}
