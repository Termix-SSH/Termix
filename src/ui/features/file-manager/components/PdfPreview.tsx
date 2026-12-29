import { useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";
// Without these the text and link layers are drawn below each page.
import "react-pdf/dist/Page/TextLayer.css";
import "react-pdf/dist/Page/AnnotationLayer.css";
import { AlertIcon, DownloadIcon } from "@/components/icons";
import { Button } from "@/components/button";
import { LoadingState } from "@/components/loading-state";
import { useTranslation } from "@/app-api";
import pdfjsWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

import { kit } from "@/components/kit-looks";
pdfjs.GlobalWorkerOptions.workerSrc = pdfjsWorkerUrl;

interface PdfPreviewProps {
  content: string;
  onDownload?: () => void;
  onMediaDimensionsChange?: (dimensions: {
    width: number;
    height: number;
  }) => void;
}

export function PdfPreview({
  content,
  onDownload,
  onMediaDimensionsChange,
}: PdfPreviewProps) {
  const { t } = useTranslation();
  const [numPages, setNumPages] = useState<number | null>(null);
  const [pageNumber, setPageNumber] = useState(1);
  const [pdfScale, setPdfScale] = useState(1.2);
  const [pdfError, setPdfError] = useState(false);

  return (
    <div className={`h-full flex flex-col ${kit.content}`}>
      <div className={`flex-shrink-0 p-4 ${kit.hoverFill} ${kit.lineBottom}`}>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPageNumber(Math.max(1, pageNumber - 1))}
                disabled={pageNumber <= 1}
              >
                {t("fileManager.previous")}
              </Button>
              <span
                className={`text-normal text-fg px-3 py-1 ${kit.content} ${kit.lineBox}`}
              >
                {t("fileManager.pageXOfY", {
                  current: pageNumber,
                  total: numPages || 0,
                })}
              </span>
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  setPageNumber(Math.min(numPages || 1, pageNumber + 1))
                }
                disabled={!numPages || pageNumber >= numPages}
              >
                {t("fileManager.next")}
              </Button>
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPdfScale(Math.max(0.5, pdfScale - 0.2))}
              >
                {t("fileManager.zoomOut")}
              </Button>
              <span
                className={`text-normal text-fg px-3 py-1 min-w-short-field text-center ${kit.content} ${kit.lineBox}`}
              >
                {Math.round(pdfScale * 100)}%
              </span>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPdfScale(Math.min(3.0, pdfScale + 0.2))}
              >
                {t("fileManager.zoomIn")}
              </Button>
            </div>
          </div>
        </div>
      </div>

      <div
        dir="ltr"
        className={`flex-1 overflow-auto thin-scrollbar p-6 ${kit.content}`}
      >
        <div className="flex justify-center">
          {pdfError ? (
            <div className="text-center text-fg-dim p-6">
              <AlertIcon className="size-preview-icon mx-auto mb-4 text-fg-dim" />
              <h3 className="text-large font-strong mb-2">
                {t("fileManager.cannotLoadPdf")}
              </h3>
              <p className="text-normal mb-4">
                {t("fileManager.pdfLoadError")}
              </p>
              {onDownload && (
                <Button
                  variant="outline"
                  onClick={onDownload}
                  className="flex items-center gap-2 mx-auto"
                >
                  <DownloadIcon className="w-4 h-4" />
                  {t("fileManager.download")}
                </Button>
              )}
            </div>
          ) : (
            <Document
              file={`data:application/pdf;base64,${content}`}
              externalLinkTarget="_blank"
              externalLinkRel="noopener noreferrer"
              onItemClick={({ pageNumber }) => setPageNumber(pageNumber)}
              onLoadSuccess={({ numPages }) => {
                setNumPages(numPages);
                setPdfError(false);

                onMediaDimensionsChange?.({
                  width: 800,
                  height: 600,
                });
              }}
              onLoadError={() => {
                setPdfError(true);
              }}
              loading={
                <div className="p-6">
                  <LoadingState label={t("fileManager.loadingPdf")} />
                </div>
              }
            >
              <Page
                pageNumber={pageNumber}
                scale={pdfScale}
                className={kit.floatShadow}
                loading={
                  <div className="p-4">
                    <LoadingState label={t("fileManager.loadingPage")} />
                  </div>
                }
              />
            </Document>
          )}
        </div>
      </div>
    </div>
  );
}
