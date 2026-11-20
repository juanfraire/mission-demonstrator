$pdf_mode = 1; # generate pdf using pdflatex
$pdflatex = "pdflatex -file-line-error -synctex=1";
$bibtex_use = 2; # run bibtex whenever necessary (splncs04h.bst)
$clean_ext .= " synctex.gz synctex.gz(busy) atfi";
@default_files = ("d46.tex"); # do not compile preamble.tex as a document
