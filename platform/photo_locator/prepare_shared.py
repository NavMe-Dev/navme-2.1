"""Run at build time; downloads only approved campus manifests, never a request-supplied URL."""
import gc
from artifact import download
from shared import data_root, prepare, registry

if __name__=='__main__':
    root=data_root();root.mkdir(parents=True,exist_ok=True)
    for campus,config in registry().items():
        index=root/(campus+'.npz')
        print(f'Preparing {campus}',flush=True)
        download(config['manifest'],index,campus)
        prepare(index,root/campus,campus)
        index.unlink();gc.collect()
        print(f'{campus} ready',flush=True)
