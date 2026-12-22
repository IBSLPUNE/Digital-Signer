frappe.ui.form.on("Sales Invoice", {
    refresh: function(frm) {
        if (frm.doc.docstatus !== 1) {
            return;
        }

        // Prevent duplicate buttons across partial refreshes
        if (frm.custom_buttons && frm.custom_buttons["Sign & Attach PDF"]) {
            frm.remove_custom_button("Sign & Attach PDF", "Sign");
        }
        if (frm.custom_buttons && frm.custom_buttons["Sign with Preview PDF"]) {
            frm.remove_custom_button("Sign with Preview PDF", "Sign");
        }

        function get_print_formats(callback) {
            frappe.call({
                method: "frappe.client.get_list",
                args: {
                    doctype: "Print Format",
                    filters: {
                        doc_type: frm.doctype,
                        disabled: 0
                    },
                    fields: ["name"],
                    limit_page_length: 100
                },
                callback: function(res) {
                    const custom_formats = (res.message || []).map(f => f.name);
                    const print_formats = ["Standard", ...custom_formats.filter(f => f !== "Standard")];
                    callback(print_formats);
                }
            });
        }

        function validate_page_range(range_str) {
            if (!range_str || !range_str.trim()) {
                return false;
            }
            const parts = range_str.split(",").map(p => p.trim());
            for (const part of parts) {
                if (/^\d+$/.test(part)) {
                    if (parseInt(part, 10) < 1) return false;
                } else if (/^(\d+)-(\d+)$/.test(part)) {
                    const [start, end] = part.split("-").map(n => parseInt(n, 10));
                    if (start < 1 || end < start) return false;
                } else {
                    return false;
                }
            }
            return true;
        }

        // 1. Sign & Attach PDF
        frm.add_custom_button("Sign & Attach PDF", function() {
            get_print_formats(function(print_formats) {
                const d = new frappe.ui.Dialog({
                    title: __("Choose Print Format"),
                    fields: [
                        {
                            label: __("Select Print Format"),
                            fieldname: "print_format",
                            fieldtype: "Select",
                            options: print_formats,
                            default: "Standard",
                            reqd: 1
                        },
                        {
                            label: __("Enter PFX Password"),
                            fieldname: "password",
                            fieldtype: "Password",
                            reqd: 1
                        },
                        {
                            label: __("Sign All Pages (Multiple Pages)"),
                            fieldname: "multiple_page_sign",
                            fieldtype: "Check",
                            depends_on: "eval: !doc.page_range_enable"
                        },
                        {
                            label: __("Sign Specific Page Range"),
                            fieldname: "page_range_enable",
                            fieldtype: "Check",
                            depends_on: "eval: !doc.multiple_page_sign"
                        },
                        {
                            label: __("Page Range (e.g., 1,3-5)"),
                            fieldname: "page_range",
                            fieldtype: "Data",
                            depends_on: "eval: doc.page_range_enable"
                        }
                    ],
                    primary_action_label: __("Sign & Attach"),
                    primary_action(values) {
                        if (values.page_range_enable && !validate_page_range(values.page_range)) {
                            frappe.msgprint(__("Please enter a valid page range (e.g., 1,3-5)."));
                            return;
                        }

                        d.hide();
                        frappe.call({
                            method: "digital_signer.api.sign_sales_invoice_pdf",
                            args: {
                                doctype: frm.doctype,
                                sales_invoice_name: frm.doc.name,
                                print_format_name: values.print_format,
                                entered_password: values.password,
                                multiple_page: values.multiple_page_sign ? 1 : 0,
                                page_range: values.page_range_enable ? (values.page_range || "") : ""
                            },
                            freeze: true,
			                freeze_message: __("Signing PDF..."),
                            callback: function(r) {
                                if (!r.exc) {
                                    frappe.show_alert({
                                        message: __("Signed PDF attached successfully!"),
                                        indicator: "green"
                                    });
                                    frm.reload_doc();
                                }
                            }
                        });
                    }
                });

                d.show();
            });
        }, __("Sign"));

        // 2. Sign with Preview PDF
        frm.add_custom_button("Sign with Preview PDF", function() {
            get_print_formats(function(print_formats) {
                let signature_data = [];
                let preview_window = null;
                let message_handler = null;

                function cleanup_preview() {
                    if (message_handler) {
                        window.removeEventListener("message", message_handler);
                        message_handler = null;
                    }
                    if (preview_window && !preview_window.closed) {
                        preview_window.close();
                    }
                    preview_window = null;
                }

                message_handler = function(event) {
                    if (event.origin !== window.location.origin) return;
                    if (!preview_window || event.source !== preview_window) return;

                    if (event.data && event.data.type === "signature_location") {
                        signature_data.push({
                            page: event.data.page,
                            x: event.data.x,
                            y: event.data.y,
                            width: event.data.width,
                            height: event.data.height
                        });
                        frappe.show_alert({
                            message: __(
                                "Location added: Page {0}, X: {1}, Y: {2} (Total: {3})",
                                [event.data.page, event.data.x, event.data.y, signature_data.length]
                            ),
                            indicator: "blue"
                        });
                    }
                };

                window.addEventListener("message", message_handler);

                const dialog = new frappe.ui.Dialog({
                    title: __("Sign PDF"),
                    fields: [
                        {
                            label: __("Select Print Format"),
                            fieldname: "print_format",
                            fieldtype: "Select",
                            options: print_formats,
                            default: "Standard",
                            reqd: 1
                        },
                        {
                            label: __("PFX Password"),
                            fieldname: "password",
                            fieldtype: "Password",
                            reqd: 1
                        },
                        {
                            label: __("Preview & Select Signature Locations"),
                            fieldname: "preview_btn",
                            fieldtype: "Button"
                        },
                        {
                            fieldname: "locations_summary",
                            fieldtype: "HTML",
                            options: `<div class="text-muted">${__("No signature locations selected yet.")}</div>`
                        }
                    ],
                    primary_action_label: __("Sign & Attach"),
                    primary_action(values) {
                        if (signature_data.length === 0) {
                            frappe.msgprint(__("Please select at least one signature location."));
                            return;
                        }

                        const payload_coords = JSON.stringify(signature_data);
                        cleanup_preview();
                        dialog.hide();

                        frappe.call({
                            method: "digital_signer.preview_api.sign_sales_invoice_pdf",
                            args: {
                                doctype: frm.doctype,
                                sales_invoice_name: frm.doc.name,
                                print_format_name: values.print_format,
                                entered_password: values.password,
                                coordinates_json: payload_coords
                            },
                            freeze: true,
			                freeze_message: __("Signing PDF..."),
                            callback: function(r) {
                                if (!r.exc) {
                                    frappe.show_alert({
                                        message: __("Signed PDF attached successfully!"),
                                        indicator: "green"
                                    });
                                    frm.reload_doc();
                                }
                            }
                        });
                    },
                    onhide: function() {
                        cleanup_preview();
                    }
                });

                const orig_show_alert_trigger = message_handler;
                message_handler = function(event) {
                    const prev_len = signature_data.length;
                    orig_show_alert_trigger(event);
                    if (signature_data.length > prev_len && dialog.fields_dict.locations_summary) {
                        const rows = signature_data
                            .map((s, idx) => `<li>#${idx + 1}: Page ${s.page} — X: ${s.x}, Y: ${s.y}</li>`)
                            .join("");
                        dialog.fields_dict.locations_summary.$wrapper.html(
                            `<div><strong>${__("Selected Locations")}:</strong><ul>${rows}</ul></div>`
                        );
                    }
                };
                window.removeEventListener("message", orig_show_alert_trigger);
                window.addEventListener("message", message_handler);

                dialog.fields_dict.preview_btn.df.click = function() {
                    const print_format = dialog.get_value("print_format");
                    if (!print_format) {
                        frappe.msgprint(__("Please select Print Format first."));
                        return;
                    }

                    const pdf_url =
                        `/api/method/frappe.utils.print_format.download_pdf` +
                        `?doctype=${encodeURIComponent(frm.doctype)}` +
                        `&name=${encodeURIComponent(frm.doc.name)}` +
                        `&format=${encodeURIComponent(print_format)}&no_letterhead=0`;

                    if (preview_window && !preview_window.closed) {
                        preview_window.focus();
                    } else {
                        preview_window = window.open("", "_blank");
                    }

                    if (!preview_window) {
                        frappe.msgprint(__("Popup blocked. Please allow popups for this site and try again."));
                        return;
                    }

                    const safe_origin = JSON.stringify(window.location.origin);
                    const safe_url = JSON.stringify(pdf_url);

                    preview_window.document.open();
                    preview_window.document.write(`
                    <!DOCTYPE html>
                    <html>
                    <head>
                        <meta charset="utf-8">
                        <title>Select Signature Location</title>
                        <style>
                            body { font-family: Arial, sans-serif; padding: 12px; margin: 0; }
                            .toolbar { position: sticky; top: 0; background: #fff; padding: 8px 0; border-bottom: 1px solid #ddd; margin-bottom: 12px; z-index: 10; }
                            .page-wrap { position: relative; display: block; margin-bottom: 20px; width: fit-content; }
                            canvas { border: 1px solid #ccc; cursor: crosshair; display: block; }
                        </style>
                    </head>
                    <body>
                        <div class="toolbar">
                            <strong>Click to place signature (multiple allowed)</strong>
                            <button id="clear-btn" type="button" style="margin-left: 12px;">Clear Marks</button>
                        </div>
                        <div id="pdf-container"></div>

                        <script src="https://cdnjs.cloudflare.com/ajax/libs/pdf.js/2.13.216/pdf.min.js"></script>
                        <script>
                            const url = ${safe_url};
                            const targetOrigin = ${safe_origin};
                            const scale = 1.5;
                            const sigWidthPt = 200;
                            const sigHeightPt = 50;
                            const container = document.getElementById("pdf-container");
                            const pages = [];

                            pdfjsLib.GlobalWorkerOptions.workerSrc =
                                "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/2.13.216/pdf.worker.min.js";

                            async function renderPdf() {
                                const pdf = await pdfjsLib.getDocument(url).promise;
                                for (let p = 1; p <= pdf.numPages; p++) {
                                    const page = await pdf.getPage(p);
                                    const viewport = page.getViewport({ scale });

                                    const wrap = document.createElement("div");
                                    wrap.className = "page-wrap";

                                    const canvas = document.createElement("canvas");
                                    const ctx = canvas.getContext("2d");
                                    canvas.width = viewport.width;
                                    canvas.height = viewport.height;
                                    canvas.dataset.page = String(p);

                                    wrap.appendChild(canvas);
                                    container.appendChild(wrap);

                                    await page.render({ canvasContext: ctx, viewport }).promise;
                                    pages.push({ pageNumber: p, canvas, viewport });

                                    canvas.addEventListener("click", (e) => {
                                        const rect = canvas.getBoundingClientRect();
                                        const clickX = e.clientX - rect.left;
                                        const clickY = e.clientY - rect.top;

                                        // Convert click to PDF points (bottom-left origin)
                                        const x = Math.round(clickX / scale);
                                        const y = Math.max(0, Math.round((rect.height - clickY) / scale - sigHeightPt));

                                        // Draw visual box aligned with the bottom-left anchor
                                        ctx.strokeStyle = "red";
                                        ctx.lineWidth = 2;
                                        ctx.strokeRect(
                                            x * scale,
                                            rect.height - (y + sigHeightPt) * scale,
                                            sigWidthPt * scale,
                                            sigHeightPt * scale
                                        );

                                        if (window.opener && !window.opener.closed) {
                                            window.opener.postMessage({
                                                type: "signature_location",
                                                page: p,
                                                x,
                                                y,
                                                width: sigWidthPt,
                                                height: sigHeightPt
                                            }, targetOrigin);
                                        }
                                    });
                                }
                            }

                            document.getElementById("clear-btn").addEventListener("click", async () => {
                                container.innerHTML = "";
                                pages.length = 0;
                                await renderPdf();
                            });

                            renderPdf().catch((err) => {
                                container.innerHTML = "<p style='color:red;'>Failed to load PDF: " + err.message + "</p>";
                            });
                        </script>
                    </body>
                    </html>
                    `);
                    preview_window.document.close();
                };

                dialog.show();
            });
        }, __("Sign"));
    }
});