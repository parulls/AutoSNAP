"use client";

import {useEffect,useRef,useState} from "react";
import UiIcon from "./ui-icon";
import ModalBackButton from "./modal-back";

export type ProgressStep={stage:string;status:string;detail?:string;at?:string};
export type TestProgress={status:string;stage:string;steps:ProgressStep[]};

/** Label tahap untuk pengguna operasional — hindari jargon teknis. */
const stageLabels:Record<string,string>={
  preparing:"Menyiapkan pengujian",
  signature_auth:"Memeriksa tanda tangan autentikasi",
  access_token:"Mengambil akses token",
  customer_token:"Token nasabah tidak digunakan",
  signature_service:"Menyiapkan tanda tangan layanan",
  api_request:"Mengirim permintaan ke layanan",
  duplicate_baseline:"Menyiapkan data pembanding di bank",
  duplicate_seed:"Menyiapkan data pembanding di bank",
  duplicate_prove:"Memeriksa transaksi duplikat",
  registration:"Mendaftarkan permintaan",
  evaluation:"Memeriksa hasil respons",
  finalizing:"Menyelesaikan pengujian",
  save_result:"Menyimpan hasil pengujian",
  save_redirect:"Memeriksa pengalihan setelah simpan",
  activity_id:"Mencari identitas aktivitas ASPI",
  pdf_download:"Mengunduh bukti PDF dari ASPI",
  pdf_store:"Menyimpan bukti PDF",
  pdf_reprocessing:"Mengambil ulang bukti PDF",
  evidence:"Menyiapkan bukti PDF ASPI",
  cancelling:"Membatalkan pengujian",
  finished:"Pengujian selesai",
};

const statusLabels:Record<string,string>={
  running:"Sedang berjalan",
  completed:"Berhasil",
  failed:"Gagal",
  cancelled:"Dibatalkan",
  cancel_requested:"Sedang dibatalkan",
  pending:"Menunggu",
  skipped:"Dilewati",
  passed:"Lulus",
  passed_http:"HTTP sesuai",
  not_evaluated:"Belum dinilai",
  unknown:"Belum diketahui",
};

function stageLabel(stage:string){return stageLabels[stage]??stage.replaceAll("_"," ");}
function statusLabel(status:string){return statusLabels[status]??status.replaceAll("_"," ");}

type Props={
  progress:TestProgress;
  running:boolean;
  formReady:boolean;
  accountBusy?:boolean;
  onCancel:()=>Promise<void>;
  onClose:()=>void;
  onRetryEvidence?:()=>Promise<void>|void;
  product?:string;
  kind?: "test" | "evidence";
};

export default function TestingProgress({progress,running,formReady,accountBusy=false,onCancel,onClose,onRetryEvidence,product="Dev Site",kind="test"}:Props){
  const end=useRef<HTMLDivElement>(null),[cancelRequested,setCancelRequested]=useState(false),[cancelError,setCancelError]=useState("");
  const stopping=cancelRequested&&running;
  const ownActive=running||progress.status==="cancel_requested";
  const canClose=!ownActive;
  const evidence=kind==="evidence";
  const statusText=ownActive
    ?(stopping||progress.status==="cancel_requested"
      ?(evidence?"Sedang menghentikan pengambilan bukti…":"Sedang menghentikan pengujian…")
      :progress.stage==="finalizing"
        ?"Menyelesaikan pengujian dan melepas sesi portal…"
        :evidence
          ?"Pengambilan ulang bukti sedang berlangsung. Request API tidak dikirim ulang."
          :"Pengujian sedang berlangsung")
    :progress.status==="unknown"
      ?"Status belum dapat dipastikan"
      :formReady
        ?(evidence?"Pengambilan bukti selesai. Formulir siap dipakai lagi.":"Pengujian selesai. Formulir siap dipakai lagi.")
        :accountBusy
          ?(evidence?"Pengambilan bukti selesai, tetapi formulir masih terkunci karena akun portal sedang dipakai proses lain.":"Pengujian selesai, tetapi formulir masih terkunci karena akun portal sedang dipakai proses lain.")
          :`Menunggu formulir ${product} siap dipakai kembali…`;

  useEffect(()=>{end.current?.scrollIntoView({block:"nearest"});},[progress.steps.length,cancelError,statusText]);
  useEffect(()=>{
    const onKey=(event:KeyboardEvent)=>{
      if(event.key!=="Escape")return;
      if(!canClose){event.preventDefault();event.stopPropagation();return;}
      onClose();
    };
    window.addEventListener("keydown",onKey,true);
    return ()=>window.removeEventListener("keydown",onKey,true);
  },[canClose,onClose]);

  async function cancel(){setCancelRequested(true);setCancelError("");try{await onCancel();}catch(error){setCancelError((error as Error).message);setCancelRequested(false);}}

  return <div className="modal-backdrop" onMouseDown={event=>{if(event.target===event.currentTarget&&!canClose){event.preventDefault();event.stopPropagation();}}} onClick={event=>{if(event.target===event.currentTarget){if(!canClose){event.preventDefault();return;}onClose();}}}>
    <section className="card edit-modal testing-terminal-modal run-modal" role="dialog" aria-modal="true" aria-labelledby="terminal-title" onClick={event=>event.stopPropagation()}>
      <div className="modal-header">
        <ModalBackButton onClick={onClose} disabled={!canClose}/>
        <div>
          <h2 id="terminal-title">{evidence?"Proses ulang bukti":"Proses pengujian"}</h2>
          <p>{statusText}</p>
        </div>
        <button type="button" className="close-button" onClick={onClose} disabled={!canClose} aria-label="Tutup" title={canClose?(formReady?"Tutup":"Tutup jendela (formulir masih terkunci)"):"Tidak dapat ditutup selama pengujian berjalan"}><UiIcon name="close"/></button>
      </div>
      <div className="modal-body">
        <div className="testing-terminal" role="log" aria-live="polite" aria-relevant="additions" tabIndex={0}>
          <div className="terminal-heading">{evidence?"Catatan proses ulang bukti":"Catatan langkah pengujian"}</div>
          {!progress.steps.length&&<div className="terminal-pending">Menunggu pembaruan proses…</div>}
          {progress.steps.map((step,index)=>{
            const time=step.at?new Date(step.at).toLocaleTimeString("id-ID",{timeZone:"Asia/Jakarta",hour12:false}):"--:--:--";
            const label=evidence&&step.stage==="finished"?"Pengambilan bukti selesai":stageLabel(step.stage);
            const detail=step.detail?.trim();
            return <div key={`${index}-${step.at??""}`} className={`terminal-line ${step.status}`}>
              <time>{time}</time>
              <span className="terminal-level">{statusLabel(step.status)}</span>
              <span>{label}{detail?` — ${detail}`:""}</span>
            </div>;
          })}
          {cancelError&&<div className="terminal-line failed"><span className="terminal-level">Gagal</span><span>Pembatalan tidak berhasil — {cancelError}</span></div>}
          {!ownActive&&accountBusy&&<div className="terminal-line failed"><span className="terminal-level">Terkunci</span><span>Formulir {product} masih terkunci karena akun portal yang sama sedang dipakai proses lain.</span></div>}
          <div ref={end}/>
        </div>
      </div>
      <div className="modal-footer terminal-actions">
        {ownActive
          ?<><span>{evidence?"Request API tidak dikirim ulang. PDF yang sudah tersimpan tetap aman.":"Permintaan yang sudah terkirim tetap tercatat di riwayat."}</span><button type="button" className="danger-button" disabled={stopping||progress.status==="cancel_requested"} onClick={()=>void cancel()}>{stopping||progress.status==="cancel_requested"?"Menghentikan…":evidence?"Batalkan pengambilan":"Batalkan pengujian"}</button></>
          :<>
            {onRetryEvidence&&formReady&&<button type="button" className="secondary-button" onClick={()=>void onRetryEvidence()}>Ambil ulang bukti</button>}
            {!canClose&&<span>{`Menunggu formulir ${product} siap dipakai kembali…`}</span>}
            <span>{formReady?"Catatan tersimpan di detail riwayat pengujian.":accountBusy?"Formulir belum siap: akun portal sedang dipakai proses lain.":"Menunggu sesi portal dilepas…"}</span>
          </>}
      </div>
    </section>
  </div>;
}
