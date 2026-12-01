"use client";
import {useEffect,useRef,useState} from "react";
import UiIcon from "./ui-icon";
import ModalBackButton from "./modal-back";

/** Preview only for official ASPI evidence PDFs (requires activityId). */
export default function PdfPreview({runId,activityId,fileName,onClose,confirmCrossUser=false}:{runId:string;activityId:string;fileName:string;onClose:()=>void;confirmCrossUser?:boolean}){
  const dialog=useRef<HTMLDialogElement>(null),[url,setUrl]=useState(""),[error,setError]=useState("");
  useEffect(()=>{const node=dialog.current;node?.showModal();return()=>node?.close();},[]);
  useEffect(()=>{
    const controller=new AbortController();let objectUrl="",active=true;
    void (async()=>{try{
      const response=await fetch("/api/autosnap",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"downloadAspiActivityPdf",id:runId,activityId,confirmCrossUser}),signal:AbortSignal.any([controller.signal,AbortSignal.timeout(60000)])});
      if(!response.ok){const data=await response.json().catch(()=>({error:`HTTP ${response.status}`}));throw Error(String(data.error));}
      const blob=await response.blob();if(!active)return;
      objectUrl=URL.createObjectURL(new Blob([blob],{type:"application/pdf"}));setUrl(objectUrl);
    }catch(cause){if(active)setError(cause instanceof Error?cause.message:"PDF gagal dimuat.");}})();
    return()=>{active=false;controller.abort();if(objectUrl)URL.revokeObjectURL(objectUrl);};
  },[runId,activityId,confirmCrossUser]);
  return <dialog ref={dialog} onCancel={event=>{event.preventDefault();onClose();}} aria-labelledby="pdf-preview-title" className="app-dialog dialog-xl">
    <div className="modal-header"><ModalBackButton onClick={onClose}/><div><h2 id="pdf-preview-title">Preview PDF</h2><p>{fileName}</p></div>
      <div className="inline-actions">{url&&<a className="text-button" href={url} download={fileName}>Download PDF</a>}
        <button type="button" className="close-button" aria-label="Tutup" title="Tutup" onClick={onClose}><UiIcon name="close"/></button>
      </div>
    </div>
    <div className="modal-body pdf-preview-body">
      {error?<p role="alert" className="field-error">{error}</p>:url?<iframe title="PDF resmi ASPI" src={url} className="pdf-preview-frame"/>:<p role="status" className="helper">Memuat PDF…</p>}
    </div>
  </dialog>;
}
