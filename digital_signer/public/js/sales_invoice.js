
frappe.ui.form.on("Sales Invoice", {
    refresh: function(frm) {
        if (frm.doc.docstatus == 1) {
            frm.add_custom_button("Sign & Attach PDF", function() {

                frappe.call({
                    method: "frappe.client.get_list",
                    args: {
                        doctype: "Print Format",
                        filters: {
                            doc_type: "Sales Invoice",
                            disabled : 0
                        },
                        fields: ["name"]
                    },
                    callback: function(res) {
                        if (res.message) {
                            let print_formats = res.message.map(f => f.name);

                            let d = new frappe.ui.Dialog({
                                title: 'Choose Print Format',
                                fields: [
                                    {
                                        label: 'Select Print Format',
                                        fieldname: 'print_format',
                                        fieldtype: 'Select',
                                        options: print_formats,
                                        reqd: 1
                                    },
                                    {
                                        fieldname: 'password',
                                        fieldtype: 'Password',
                                        label: 'Enter PFX Password',
                                        reqd: 1
                                    },
                                    {
                                        fieldname: 'multiple_page_sign',
                                        fieldtype: 'Check',
                                        label: 'Sign All Pages (Multiple Pages)',
                                        depends_on: 'eval: !doc.page_range_enable'
                                    },
                                    {
                                        fieldname: 'page_range_enable',
                                        fieldtype: 'Check',
                                        label: 'Sign Specific Page Range',
                                        depends_on: 'eval: !doc.multiple_page_sign'
                                    },
                                    {
                                        fieldname: 'page_range',
                                        fieldtype: 'Data',
                                        label: 'Page Range (e.g., 1,3-5)',
                                        depends_on: 'eval: doc.page_range_enable'
                                    }
                                ],
                                primary_action_label: 'Sign & Attach',
                                primary_action(values) {
                                    d.hide();
                                    frappe.call({
                                        method: "digital_signer.api.sign_sales_invoice_pdf",
                                        args: {
                                            doctype: frm.doctype,
                                            sales_invoice_name: frm.doc.name,
                                            print_format_name: values.print_format,
                                            entered_password: values.password,
                                            multiple_page: values.multiple_page_sign ? 1 : 0,
                                            page_range: values.page_range || ""
                                        },
                                        callback: function(r) {
                                            if (!r.exc) {
                                                frappe.msgprint("Signed PDF attached successfully!");
                                                frm.reload_doc();
                                            }
                                        }
                                    });
                                }
                            });

                            d.show();
                        }
                    }
                });
            },"Sign");
            frm.add_custom_button("Sign with Preview PDF", function() {

                frappe.call({
                    method: "frappe.client.get_list",
                    args: {
                        doctype: "Print Format",
                        filters: {
                            doc_type: "Sales Invoice",
                            disabled: 0
                        },
                        fields: ["name"]
                    },
                    callback: function(res) {
                        if (res.message) {
                            let print_formats = res.message.map(f => f.name);
                            let signature_data = []; // array to hold multiple signature locations

                            const dialog = new frappe.ui.Dialog({
                                title: 'Sign PDF',
                                fields: [
                                    {
                                        label: 'Select Print Format',
                                        fieldname: 'print_format',
                                        fieldtype: 'Select',
                                        options: print_formats,
                                        reqd: 1
                                    },
                                    {
                                        label: 'PFX Password',
                                        fieldname: 'password',
                                        fieldtype: 'Password',
                                        reqd: 1
                                    },
                                    {
                                        label: 'Preview & Select Signature Locations',
                                        fieldname: 'preview_btn',
                                        fieldtype: 'Button'
                                    }
                                ],
                                primary_action_label: 'Sign & Attach',
                                primary_action(values) {
                                    if (signature_data.length === 0) {
                                        frappe.msgprint("Please select at least one signature location.");
                                        return;
                                    }
                                    dialog.hide();
                                    frappe.call({
                                        method: "digital_signer.preview_api.sign_sales_invoice_pdf",
                                        args: {
                                            doctype: frm.doctype,
                                            sales_invoice_name: frm.doc.name,
                                            print_format_name: values.print_format,
                                            entered_password: values.password,
                                            coordinates_json: JSON.stringify(signature_data) // send locations as JSON string
                                        },
                                        callback: function(r) {
                                            if (!r.exc) {
                                                frappe.msgprint("Signed PDF attached successfully!");
                                                frm.reload_doc();
                                            }
                                        }
                                    });
                                }
                            });

                            // Preview button click: open PDF pages with canvas and allow multiple signature clicks
                            dialog.fields_dict.preview_btn.df.click = function () {

                const print_format = dialog.get_value("print_format");
                if (!print_format) {
                    frappe.msgprint("Please select Print Format first.");
                    return;
                }

                const pdf_url =
                    `/api/method/frappe.utils.print_format.download_pdf` +
                    `?doctype=Sales Invoice&name=${frm.doc.name}` +
                    `&format=${print_format}&no_letterhead=0`;

                const previewWindow = window.open("", "_blank");

                previewWindow.document.write(`
                <html>
                <head>
                    <title>Select Signature Location</title>
                    <style>
                        body { font-family: Arial; padding: 10px; }
                        canvas { border: 1px solid #ccc; margin-bottom: 20px; cursor: crosshair; }
                    </style>
                </head>
                <body>
                    <h3>Click to place signature (multiple allowed)</h3>
                    <div id="pdf-container"></div>

                    <script src="https://cdnjs.cloudflare.com/ajax/libs/pdf.js/2.13.216/pdf.min.js"></script>
                    <script>
                        const url = "${pdf_url}";
                        const scale = 1.5;
                        const container = document.getElementById("pdf-container");

                        pdfjsLib.GlobalWorkerOptions.workerSrc =
                            "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/2.13.216/pdf.worker.min.js";

                        pdfjsLib.getDocument(url).promise.then(pdf => {
                            for (let p = 1; p <= pdf.numPages; p++) {
                                pdf.getPage(p).then(page => {

                                    const viewport = page.getViewport({ scale });
                                    const canvas = document.createElement("canvas");
                                    const ctx = canvas.getContext("2d");

                                    canvas.width = viewport.width;
                                    canvas.height = viewport.height;
                                    canvas.dataset.page = p;

                                    page.render({ canvasContext: ctx, viewport });

                                    canvas.addEventListener("click", e => {
                                        const rect = canvas.getBoundingClientRect();
                                        const x = Math.round((e.clientX - rect.left) / scale);
                                        const y = Math.round((rect.height - (e.clientY - rect.top)) / scale);

                                        // Draw visual preview
                                        ctx.strokeStyle = "red";
                                        ctx.lineWidth = 2;
                                        ctx.strokeRect(
                                            e.clientX - rect.left,
                                            e.clientY - rect.top - 40,
                                            200 * scale,
                                            50 * scale
                                        );

                                        window.opener.postMessage({
                                            type: "signature_location",
                                            x,
                                            y,
                                            page: parseInt(canvas.dataset.page)
                                        }, "*");
                                    });

                                    container.appendChild(canvas);
                                });
                            }
                        });
                    </script>
                </body>
                </html>
                `);

                previewWindow.document.close();
            };

                            // Listen for messages from popup window with clicked signature locations
                            window.addEventListener("message", function(event) {
                                if (event.data && event.data.type === "signature_location") {
                                    signature_data.push(event.data);
                                    frappe.msgprint(`Signature location added: Page ${event.data.page}, X: ${event.data.x}, Y: ${event.data.y}`);
                                }
                            });

                            dialog.show();
                        }
                    }
                });
            },"Sign");
        }
    }
});




